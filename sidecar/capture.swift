// Screen capture sidecar.
// Usage:
//   capture list-windows
//   capture <outputDir> display <displayID>
//   capture <outputDir> area <displayID> <x> <y> <w> <h>   (points, rel. to display)
//   capture <outputDir> window <windowID>
//   capture <outputDir> synthetic
//
// Records the target (cursor hidden) to <outputDir>/screen.mp4 via
// ScreenCaptureKit + AVAssetWriter, and appends input events as JSON lines to
// <outputDir>/events.jsonl. Event timestamps are seconds relative to the first
// captured video frame; coordinates are normalized 0..1 within the captured region.
//
// Protocol: prints one JSON status object per line on stdout
//   {"status":"recording"}         capture has started
//   {"status":"done","duration":N} finished after receiving "stop" on stdin
//   {"status":"error","message":S} fatal error
// Send the line "stop" on stdin to finish cleanly.

import AVFoundation
import AppKit
import CoreGraphics
import CoreMedia
import Foundation
import ScreenCaptureKit

func emitStatus(_ dict: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: dict)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

func fail(_ message: String) -> Never {
    emitStatus(["status": "error", "message": message])
    exit(1)
}

let args = CommandLine.arguments

// Build the on-screen window list from CGWindowListCopyWindowInfo alone. This is
// a fast, synchronous CoreGraphics call (no ScreenCaptureKit), which is how
// native pickers refresh at UI rate. Windows are returned strictly front-to-back
// (topmost first), with bounds in global CG points (origin: main display
// top-left) — the same coordinate space the picker hit-tests against.
func windowSnapshot() -> [[String: Any]] {
    let cgList =
        (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]]) ?? []
    var items: [[String: Any]] = []
    for info in cgList {
        guard let boundsDict = info[kCGWindowBounds as String] as? [String: Any],
              let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary),
              bounds.width > 60, bounds.height > 60,
              let title = info[kCGWindowName as String] as? String, !title.isEmpty
        else { continue }
        items.append([
            "id": info[kCGWindowNumber as String] as? Int ?? 0,
            "title": title,
            "app": info[kCGWindowOwnerName as String] as? String ?? "",
            // Owning process PID, so the picker can reliably exclude our own
            // app's windows (recorder island, overlay, editor) by process.
            "pid": info[kCGWindowOwnerPID as String] as? Int ?? 0,
            "x": Int(bounds.origin.x),
            "y": Int(bounds.origin.y),
            "width": Int(bounds.width),
            "height": Int(bounds.height),
            "layer": info[kCGWindowLayer as String] as? Int ?? 0
        ])
    }
    return items
}

// Subcommand: print on-screen windows as JSON once, then exit. Used for the
// window picker's instant first paint (the stream below keeps it fresh).
if args.count >= 2 && args[1] == "list-windows" {
    let data = try! JSONSerialization.data(withJSONObject: windowSnapshot())
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    exit(0)
}

// Subcommand: continuously stream the on-screen window list as JSON lines until
// stdin closes or receives "stop". Polls quickly and only emits on change so
// the picker can highlight windows the moment they move/open/close.
if args.count >= 2 && args[1] == "watch-windows" {
    var lastJSON = ""
    func emitIfChanged() {
        guard let data = try? JSONSerialization.data(withJSONObject: windowSnapshot()),
              let json = String(data: data, encoding: .utf8), json != lastJSON else { return }
        lastJSON = json
        FileHandle.standardOutput.write((json + "\n").data(using: .utf8)!)
    }
    // Exit when the parent closes stdin (or asks us to stop).
    DispatchQueue.global().async {
        while let line = readLine(strippingNewline: true) {
            if line == "stop" { break }
        }
        exit(0)
    }
    let timer = Timer(timeInterval: 0.12, repeats: true) { _ in emitIfChanged() }
    RunLoop.main.add(timer, forMode: .common)
    emitIfChanged()
    RunLoop.main.run()
    exit(0)
}

// Subcommand: print running applications that own on-screen windows as JSON,
// then exit. Used by the audio picker to choose which apps to record.
if args.count >= 2 && args[1] == "list-apps" {
    let sem = DispatchSemaphore(value: 0)
    SCShareableContent.getExcludingDesktopWindows(true, onScreenWindowsOnly: true) { content, _ in
        var seen = Set<String>()
        var items: [[String: Any]] = []
        for w in content?.windows ?? [] {
            guard let app = w.owningApplication,
                  !app.bundleIdentifier.isEmpty,
                  !app.applicationName.isEmpty,
                  let title = w.title, !title.isEmpty else { continue }
            if seen.contains(app.bundleIdentifier) { continue }
            seen.insert(app.bundleIdentifier)
            items.append(["id": app.bundleIdentifier, "name": app.applicationName])
        }
        items.sort { ($0["name"] as! String).lowercased() < ($1["name"] as! String).lowercased() }
        let data = try! JSONSerialization.data(withJSONObject: items)
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write("\n".data(using: .utf8)!)
        sem.signal()
    }
    sem.wait()
    exit(0)
}

guard args.count >= 3 else {
    fail("usage: capture <outputDir> <display|window|area|synthetic> <params...>")
}
let outputDir = args[1]
let mode = args[2]

// System-audio capture is opt-in via the environment so it doesn't disturb the
// positional argument parsing below.
let audioEnabled = ProcessInfo.processInfo.environment["CAPTURE_SYSTEM_AUDIO"] == "1"
// Bundle identifiers to capture audio from. Empty (with audio enabled) means all
// apps ("system audio"); non-empty restricts audio to just those applications.
let audioAppIds = (ProcessInfo.processInfo.environment["CAPTURE_AUDIO_APPS"] ?? "")
    .split(separator: ",").map(String.init).filter { !$0.isEmpty }

try? FileManager.default.createDirectory(atPath: outputDir, withIntermediateDirectories: true)
let videoPath = outputDir + "/screen.mp4"
let eventsPath = outputDir + "/events.jsonl"
try? FileManager.default.removeItem(atPath: videoPath)
FileManager.default.createFile(atPath: eventsPath, contents: nil)
guard let eventsHandle = FileHandle(forWritingAtPath: eventsPath) else {
    fail("cannot open events file")
}

final class EventLog {
    private let lock = NSLock()
    private let handle: FileHandle
    /// Host-clock seconds of the first video frame; events before this are dropped.
    var baseline: Double?

    init(handle: FileHandle) { self.handle = handle }

    func write(_ line: String) {
        lock.lock()
        handle.write((line + "\n").data(using: .utf8)!)
        lock.unlock()
    }

    func setBaseline(_ value: Double, metaLine: String) {
        lock.lock()
        if baseline == nil {
            handle.write((metaLine + "\n").data(using: .utf8)!)
            baseline = value
        }
        lock.unlock()
    }

    func relativeTime() -> Double? {
        guard let base = baseline else { return nil }
        let now = CMClockGetTime(CMClockGetHostTimeClock()).seconds
        let t = now - base
        return t >= 0 ? t : nil
    }
}

let eventLog = EventLog(handle: eventsHandle)

// --- Synthetic capture for isolated E2E tests --------------------------------

final class StopFlag {
    private let lock = NSLock()
    private var stopped = false

    func stop() {
        lock.lock()
        stopped = true
        lock.unlock()
    }

    func isStopped() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return stopped
    }
}

/// Write a small, valid H.264 MP4 without querying ScreenCaptureKit, installing
/// event taps, reading input devices, or touching the user's desktop.
func runSyntheticCapture() -> Never {
    let width = 640
    let height = 360
    let fps: Int32 = 30

    guard let writer = try? AVAssetWriter(url: URL(fileURLWithPath: videoPath), fileType: .mp4) else {
        fail("cannot create synthetic asset writer")
    }
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: width,
        AVVideoHeightKey: height,
        AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: 1_500_000,
            AVVideoExpectedSourceFrameRateKey: fps,
            AVVideoMaxKeyFrameIntervalKey: fps,
            // Avoid B-frames in the tiny fixture. Chromium's progressive
            // demuxer is more reliable with this simple baseline stream.
            AVVideoProfileLevelKey: AVVideoProfileLevelH264BaselineAutoLevel,
        ],
    ])
    input.expectsMediaDataInRealTime = true
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: input,
        sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: width,
            kCVPixelBufferHeightKey as String: height,
        ]
    )
    writer.shouldOptimizeForNetworkUse = true
    writer.add(input)
    guard writer.startWriting() else {
        fail("synthetic writer failed to start")
    }
    writer.startSession(atSourceTime: .zero)
    eventLog.write("""
    {"type":"meta","videoWidth":\(width),"videoHeight":\(height),\
    "displayWidth":\(width),"displayHeight":\(height),"hasAudio":false}
    """)

    let stop = StopFlag()
    DispatchQueue.global().async {
        while let line = readLine(strippingNewline: true) {
            if line == "stop" {
                stop.stop()
                return
            }
        }
        stop.stop()
    }

    emitStatus(["status": "recording"])
    let frameDuration = 1.0 / Double(fps)
    let startedAt = CFAbsoluteTimeGetCurrent()
    var frame: Int64 = 0

    while !stop.isStopped() || frame < 2 {
        while !input.isReadyForMoreMediaData {
            Thread.sleep(forTimeInterval: 0.002)
        }
        guard let pool = adaptor.pixelBufferPool else {
            fail("synthetic pixel buffer pool unavailable")
        }
        var optionalBuffer: CVPixelBuffer?
        guard CVPixelBufferPoolCreatePixelBuffer(nil, pool, &optionalBuffer) == kCVReturnSuccess,
              let buffer = optionalBuffer else {
            fail("cannot create synthetic frame")
        }

        CVPixelBufferLockBaseAddress(buffer, [])
        if let address = CVPixelBufferGetBaseAddress(buffer) {
            let stride = CVPixelBufferGetBytesPerRow(buffer)
            memset(address, 0x20, stride * height)
            let bytes = address.assumingMemoryBound(to: UInt8.self)
            let barX = Int(frame * 5) % width
            for y in 0..<height {
                let row = bytes.advanced(by: y * stride)
                for x in barX..<min(width, barX + 72) {
                    row[x * 4] = 0xf0
                    row[x * 4 + 1] = 0x78
                    row[x * 4 + 2] = 0x38
                    row[x * 4 + 3] = 0xff
                }
            }
        }
        CVPixelBufferUnlockBaseAddress(buffer, [])

        let pts = CMTime(value: frame, timescale: fps)
        guard adaptor.append(buffer, withPresentationTime: pts) else {
            fail("failed to append synthetic frame")
        }
        frame += 1

        let nextFrameAt = startedAt + Double(frame) * frameDuration
        let delay = nextFrameAt - CFAbsoluteTimeGetCurrent()
        if delay > 0 {
            Thread.sleep(forTimeInterval: delay)
        }
    }

    input.markAsFinished()
    let finishSem = DispatchSemaphore(value: 0)
    writer.finishWriting { finishSem.signal() }
    finishSem.wait()
    eventsHandle.closeFile()

    guard writer.status == .completed else {
        fail(writer.error?.localizedDescription ?? "synthetic writer did not complete")
    }
    emitStatus(["status": "done", "duration": Double(frame) / Double(fps)])
    exit(0)
}

if mode == "synthetic" {
    runSyntheticCapture()
}

// --- Resolve capture target (display / area / window) -----------------------

// Window capture via ScreenCaptureKit needs a window-server (CGS) connection,
// which a plain CLI tool lacks. Initializing NSApplication establishes it.
let nsApp = NSApplication.shared
nsApp.setActivationPolicy(.accessory)

var contentDisplays: [SCDisplay] = []
var contentWindows: [SCWindow] = []
var contentApplications: [SCRunningApplication] = []
let contentSem = DispatchSemaphore(value: 0)
SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { content, error in
    if let content {
        contentDisplays = content.displays
        contentWindows = content.windows
        contentApplications = content.applications
    } else if let error {
        FileHandle.standardError.write(("content error: \(error)\n").data(using: .utf8)!)
    }
    contentSem.signal()
}
contentSem.wait()

func displayScale(_ d: SCDisplay) -> Double {
    let bounds = CGDisplayBounds(d.displayID)
    if let m = CGDisplayCopyDisplayMode(d.displayID), bounds.width > 0 {
        return Double(m.pixelWidth) / Double(bounds.width)
    }
    return 2.0
}

var filter: SCContentFilter
var pixelWidth = 0
var pixelHeight = 0
// Region of the global (points) coordinate space that the video covers; used to
// normalize input-event coordinates to 0..1 within the captured content.
var captureRect = CGRect.zero
// Non-nil for area capture: crop rect relative to the display origin.
var sourceRect: CGRect?
// Display used to anchor a per-application audio-only capture filter.
var audioDisplay: SCDisplay?

switch mode {
case "display", "area":
    guard args.count >= 4, let did = UInt32(args[3]) else {
        fail("usage: capture <dir> \(mode) <displayID> ...")
    }
    guard let display = contentDisplays.first(where: { $0.displayID == did }) ?? contentDisplays.first else {
        fail("no capturable display found (screen recording permission?)")
    }
    audioDisplay = display
    let bounds = CGDisplayBounds(display.displayID)
    let scale = displayScale(display)
    // Optionally exclude a window (our own recording widget) from the capture.
    func excluded(_ idArg: Int) -> [SCWindow] {
        guard args.count > idArg, let exId = UInt32(args[idArg]),
              let w = contentWindows.first(where: { $0.windowID == exId }) else { return [] }
        return [w]
    }
    if mode == "area" {
        guard args.count >= 8,
              let ax = Double(args[4]), let ay = Double(args[5]),
              let aw = Double(args[6]), let ah = Double(args[7]) else {
            fail("usage: capture <dir> area <displayID> <x> <y> <w> <h>")
        }
        filter = SCContentFilter(display: display, excludingWindows: excluded(8))
        let rx = max(0, ax)
        let ry = max(0, ay)
        let rw = max(2, min(aw, bounds.width - rx))
        let rh = max(2, min(ah, bounds.height - ry))
        sourceRect = CGRect(x: rx, y: ry, width: rw, height: rh)
        captureRect = CGRect(x: bounds.minX + rx, y: bounds.minY + ry, width: rw, height: rh)
        pixelWidth = Int(rw * scale) / 2 * 2
        pixelHeight = Int(rh * scale) / 2 * 2
    } else {
        filter = SCContentFilter(display: display, excludingWindows: excluded(4))
        captureRect = bounds
        pixelWidth = Int(bounds.width * scale) / 2 * 2
        pixelHeight = Int(bounds.height * scale) / 2 * 2
    }
case "window":
    guard args.count >= 4, let wid = UInt32(args[3]),
          let window = contentWindows.first(where: { $0.windowID == wid }) else {
        fail("window not found (it may have closed)")
    }
    filter = SCContentFilter(desktopIndependentWindow: window)
    captureRect = window.frame
    let disp = contentDisplays.first { CGDisplayBounds($0.displayID).intersects(window.frame) }
    audioDisplay = disp ?? contentDisplays.first
    let scale = disp.map(displayScale) ?? 2.0
    pixelWidth = Int(window.frame.width * scale) / 2 * 2
    pixelHeight = Int(window.frame.height * scale) / 2 * 2
default:
    fail("unknown capture mode: \(mode)")
}

// Keep dimensions H.264/WebCodecs-friendly.
let maxDim = 4096.0
let downscale = min(1.0, maxDim / Double(max(pixelWidth, pixelHeight)))
pixelWidth = max(2, Int(Double(pixelWidth) * downscale) / 2 * 2)
pixelHeight = max(2, Int(Double(pixelHeight) * downscale) / 2 * 2)

// --- Asset writer ------------------------------------------------------------

guard let writer = try? AVAssetWriter(url: URL(fileURLWithPath: videoPath), fileType: .mp4) else {
    fail("cannot create asset writer")
}
let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: pixelWidth,
    AVVideoHeightKey: pixelHeight,
    AVVideoCompressionPropertiesKey: [
        // High-bitrate master: this file is re-encoded on export, so favor a
        // near-transparent capture (crisp text/gradients) over small size.
        AVVideoAverageBitRateKey: min(120_000_000, pixelWidth * pixelHeight * 8),
        AVVideoExpectedSourceFrameRateKey: 60,
        AVVideoMaxKeyFrameIntervalKey: 120,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    ],
])
writerInput.expectsMediaDataInRealTime = true
// Write the moov atom at the front so the file decodes progressively when
// served over media:// (otherwise large recordings fail to demux in Chromium).
writer.shouldOptimizeForNetworkUse = true
writer.add(writerInput)

// Optional AAC audio track (system audio via ScreenCaptureKit).
var audioInput: AVAssetWriterInput?
if audioEnabled {
    let ai = AVAssetWriterInput(mediaType: .audio, outputSettings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: 48000,
        AVNumberOfChannelsKey: 2,
        AVEncoderBitRateKey: 128_000,
    ])
    ai.expectsMediaDataInRealTime = true
    if writer.canAdd(ai) {
        writer.add(ai)
        audioInput = ai
    }
}

guard writer.startWriting() else {
    fail("writer failed to start: \(writer.error.map(String.init(describing:)) ?? "unknown")")
}

// --- Stream output -----------------------------------------------------------

final class StreamOutput: NSObject, SCStreamOutput, SCStreamDelegate {
    let writer: AVAssetWriter
    let input: AVAssetWriterInput
    let audioInput: AVAssetWriterInput?
    let log: EventLog
    let metaLine: String
    var firstPTS: CMTime?
    var lastPTS: CMTime?

    init(writer: AVAssetWriter, input: AVAssetWriterInput, audioInput: AVAssetWriterInput?, log: EventLog, metaLine: String) {
        self.writer = writer
        self.input = input
        self.audioInput = audioInput
        self.log = log
        self.metaLine = metaLine
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        // Audio: append once the writer session has started (on the first video
        // frame) and the sample is at/after the session start time.
        if type == .audio {
            guard let audioInput, let first = firstPTS, sampleBuffer.isValid else { return }
            let apts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
            guard CMTimeCompare(apts, first) >= 0, audioInput.isReadyForMoreMediaData else { return }
            audioInput.append(sampleBuffer)
            return
        }
        guard type == .screen,
              sampleBuffer.isValid,
              CMSampleBufferGetImageBuffer(sampleBuffer) != nil else { return }
        guard let attachmentsArray = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
                as? [[SCStreamFrameInfo: Any]],
              let attachments = attachmentsArray.first,
              let statusRaw = attachments[.status] as? Int,
              let status = SCFrameStatus(rawValue: statusRaw),
              status == .complete else { return }

        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        if firstPTS == nil {
            firstPTS = pts
            writer.startSession(atSourceTime: pts)
            // SCStream PTS is on the host clock, so input events can share it.
            log.setBaseline(pts.seconds, metaLine: metaLine)
        }
        lastPTS = pts
        if input.isReadyForMoreMediaData {
            input.append(sampleBuffer)
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        emitStatus(["status": "error", "message": "stream stopped: \(error.localizedDescription)"])
        exit(1)
    }
}

let metaLine = """
{"type":"meta","videoWidth":\(pixelWidth),"videoHeight":\(pixelHeight),\
"displayWidth":\(Int(captureRect.width)),"displayHeight":\(Int(captureRect.height)),\
"hasAudio":\(audioInput != nil)}
"""
let output = StreamOutput(writer: writer, input: writerInput, audioInput: audioInput, log: eventLog, metaLine: metaLine)

let config = SCStreamConfiguration()
config.width = pixelWidth
config.height = pixelHeight
config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
config.pixelFormat = kCVPixelFormatType_32BGRA
config.showsCursor = false
config.queueDepth = 8
if let sr = sourceRect {
    config.sourceRect = sr
}
// When specific apps are chosen, their audio is captured on a dedicated stream
// (below) so the main video filter stays untouched; otherwise capture all audio
// inline on the main stream.
let mainStreamAudio = audioInput != nil && audioAppIds.isEmpty
if mainStreamAudio {
    config.capturesAudio = true
    config.sampleRate = 48000
    config.channelCount = 2
    config.excludesCurrentProcessAudio = true
}

let stream = SCStream(filter: filter, configuration: config, delegate: output)
let sampleQueue = DispatchQueue(label: "capture.samples")
do {
    try stream.addStreamOutput(output, type: .screen, sampleHandlerQueue: sampleQueue)
} catch {
    fail("addStreamOutput failed: \(error.localizedDescription)")
}
if mainStreamAudio {
    let audioQueue = DispatchQueue(label: "capture.audio")
    do {
        try stream.addStreamOutput(output, type: .audio, sampleHandlerQueue: audioQueue)
    } catch {
        // Non-fatal: keep recording video even if audio can't attach.
        FileHandle.standardError.write(("audio output failed: \(error.localizedDescription)\n").data(using: .utf8)!)
    }
}

// Dedicated audio-only stream restricted to the chosen applications. Its tiny
// video output is never consumed; only the .audio samples are written. PTS come
// from the same host clock as the main stream, so they line up with the video.
var appAudioStream: SCStream?
if audioInput != nil, !audioAppIds.isEmpty, let audioDisplay {
    let apps = contentApplications.filter { audioAppIds.contains($0.bundleIdentifier) }
    if apps.isEmpty {
        FileHandle.standardError.write("none of the requested audio apps are running\n".data(using: .utf8)!)
    } else {
        let audioFilter = SCContentFilter(display: audioDisplay, including: apps, exceptingWindows: [])
        let acfg = SCStreamConfiguration()
        acfg.capturesAudio = true
        acfg.sampleRate = 48000
        acfg.channelCount = 2
        acfg.excludesCurrentProcessAudio = true
        acfg.width = 2
        acfg.height = 2
        acfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        let astream = SCStream(filter: audioFilter, configuration: acfg, delegate: nil)
        do {
            try astream.addStreamOutput(output, type: .audio, sampleHandlerQueue: DispatchQueue(label: "capture.audio.apps"))
            appAudioStream = astream
        } catch {
            FileHandle.standardError.write(("app audio output failed: \(error.localizedDescription)\n").data(using: .utf8)!)
        }
    }
}

let startSem = DispatchSemaphore(value: 0)
var startError: Error?
stream.startCapture { error in
    startError = error
    startSem.signal()
}
startSem.wait()
if let startError {
    fail("startCapture failed: \(startError.localizedDescription)")
}
if let appAudioStream {
    let audioStartSem = DispatchSemaphore(value: 0)
    appAudioStream.startCapture { error in
        if let error {
            FileHandle.standardError.write(("app audio capture failed: \(error.localizedDescription)\n").data(using: .utf8)!)
        }
        audioStartSem.signal()
    }
    audioStartSem.wait()
}
emitStatus(["status": "recording"])

// --- Input event tap ----------------------------------------------------------

// Prompt for accessibility if needed (required for listen-only event taps).
let axOptions = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
_ = AXIsProcessTrustedWithOptions(axOptions)

func normalize(_ location: CGPoint) -> (Double, Double) {
    let x = (location.x - captureRect.minX) / captureRect.width
    let y = (location.y - captureRect.minY) / captureRect.height
    return (min(max(x, 0), 1), min(max(y, 0), 1))
}

var lastMoveT: Double = -1

let tapCallback: CGEventTapCallBack = { _, type, event, _ in
    guard let t = eventLog.relativeTime() else { return Unmanaged.passUnretained(event) }
    let (x, y) = normalize(event.location)
    switch type {
    case .mouseMoved, .leftMouseDragged, .rightMouseDragged:
        if t - lastMoveT >= 1.0 / 120.0 {
            lastMoveT = t
            eventLog.write(String(format: #"{"type":"move","t":%.4f,"x":%.5f,"y":%.5f}"#, t, x, y))
        }
    case .leftMouseDown, .rightMouseDown:
        let button = type == .leftMouseDown ? "left" : "right"
        eventLog.write(String(format: #"{"type":"down","t":%.4f,"x":%.5f,"y":%.5f,"button":"%@"}"#, t, x, y, button))
    case .leftMouseUp, .rightMouseUp:
        let button = type == .leftMouseUp ? "left" : "right"
        eventLog.write(String(format: #"{"type":"up","t":%.4f,"x":%.5f,"y":%.5f,"button":"%@"}"#, t, x, y, button))
    case .scrollWheel:
        eventLog.write(String(format: #"{"type":"scroll","t":%.4f,"x":%.5f,"y":%.5f}"#, t, x, y))
    case .keyDown:
        // Autorepeat would spam the log (and the keystroke overlay) while a key is held.
        if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 { break }
        let code = event.getIntegerValueField(.keyboardEventKeycode)
        var mods = 0
        if event.flags.contains(.maskCommand) { mods |= 1 }
        if event.flags.contains(.maskShift) { mods |= 2 }
        if event.flags.contains(.maskAlternate) { mods |= 4 }
        if event.flags.contains(.maskControl) { mods |= 8 }
        eventLog.write(String(format: #"{"type":"key","t":%.4f,"code":%d,"mods":%d}"#, t, code, mods))
    default:
        break
    }
    return Unmanaged.passUnretained(event)
}

let mouseMask: CGEventMask =
    (1 << CGEventType.mouseMoved.rawValue) |
    (1 << CGEventType.leftMouseDown.rawValue) |
    (1 << CGEventType.leftMouseUp.rawValue) |
    (1 << CGEventType.rightMouseDown.rawValue) |
    (1 << CGEventType.rightMouseUp.rawValue) |
    (1 << CGEventType.leftMouseDragged.rawValue) |
    (1 << CGEventType.rightMouseDragged.rawValue) |
    (1 << CGEventType.scrollWheel.rawValue)
let fullMask = mouseMask | (1 << CGEventType.keyDown.rawValue)

var tap = CGEvent.tapCreate(
    tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
    eventsOfInterest: fullMask, callback: tapCallback, userInfo: nil)
if tap == nil {
    // Key events need extra permission on some systems; retry mouse-only.
    tap = CGEvent.tapCreate(
        tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
        eventsOfInterest: mouseMask, callback: tapCallback, userInfo: nil)
}

if let tap {
    let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    CGEvent.tapEnable(tap: tap, enable: true)
} else {
    // No accessibility permission: fall back to polling the cursor position.
    FileHandle.standardError.write("event tap unavailable; polling cursor only\n".data(using: .utf8)!)
    let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { _ in
        guard let t = eventLog.relativeTime(),
              let event = CGEvent(source: nil) else { return }
        let (x, y) = normalize(event.location)
        eventLog.write(String(format: #"{"type":"move","t":%.4f,"x":%.5f,"y":%.5f}"#, t, x, y))
    }
    RunLoop.main.add(timer, forMode: .common)
}

// --- Shutdown -----------------------------------------------------------------

func finishAndExit() {
    let stopSem = DispatchSemaphore(value: 0)
    stream.stopCapture { _ in stopSem.signal() }
    stopSem.wait()

    if let appAudioStream {
        let audioStopSem = DispatchSemaphore(value: 0)
        appAudioStream.stopCapture { _ in audioStopSem.signal() }
        audioStopSem.wait()
    }

    writerInput.markAsFinished()
    audioInput?.markAsFinished()
    let finishSem = DispatchSemaphore(value: 0)
    writer.finishWriting { finishSem.signal() }
    finishSem.wait()

    if writer.status != .completed {
        eventsHandle.closeFile()
        let message = writer.error?.localizedDescription ?? "recording writer did not complete"
        emitStatus(["status": "error", "message": message])
        exit(1)
    }

    var duration = 0.0
    if let first = output.firstPTS, let last = output.lastPTS {
        duration = last.seconds - first.seconds + 1.0 / 60.0
    }
    eventsHandle.closeFile()
    emitStatus(["status": "done", "duration": duration])
    exit(0)
}

DispatchQueue.global().async {
    while let line = readLine(strippingNewline: true) {
        if line == "stop" {
            DispatchQueue.main.async { finishAndExit() }
            return
        }
    }
    // stdin closed (parent died): finish cleanly rather than losing the file.
    DispatchQueue.main.async { finishAndExit() }
}

signal(SIGINT, SIG_IGN)
signal(SIGTERM, SIG_IGN)
let sigintSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
sigintSource.setEventHandler { finishAndExit() }
sigintSource.resume()
let sigtermSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
sigtermSource.setEventHandler { finishAndExit() }
sigtermSource.resume()

CFRunLoopRun()
