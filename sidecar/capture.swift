// Screen capture sidecar.
// Usage:
//   capture list-windows
//   capture <outputDir> display <displayID>
//   capture <outputDir> area <displayID> <x> <y> <w> <h>   (points, rel. to display)
//   capture <outputDir> window <windowID>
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

// Subcommand: print on-screen windows as JSON, then exit. Used by the window picker.
if args.count >= 2 && args[1] == "list-windows" {
    let sem = DispatchSemaphore(value: 0)
    SCShareableContent.getExcludingDesktopWindows(true, onScreenWindowsOnly: true) { content, _ in
        var items: [[String: Any]] = []
        for w in content?.windows ?? [] {
            guard let title = w.title, !title.isEmpty,
                  w.frame.width > 60, w.frame.height > 60,
                  w.isOnScreen else { continue }
            items.append([
                "id": Int(w.windowID),
                "title": title,
                "app": w.owningApplication?.applicationName ?? "",
                "width": Int(w.frame.width),
                "height": Int(w.frame.height)
            ])
        }
        let data = try! JSONSerialization.data(withJSONObject: items)
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write("\n".data(using: .utf8)!)
        sem.signal()
    }
    sem.wait()
    exit(0)
}

guard args.count >= 3 else {
    fail("usage: capture <outputDir> <display|window|area> <params...>")
}
let outputDir = args[1]
let mode = args[2]

// System-audio capture is opt-in via the environment so it doesn't disturb the
// positional argument parsing below.
let audioEnabled = ProcessInfo.processInfo.environment["CAPTURE_SYSTEM_AUDIO"] == "1"

// Window capture via ScreenCaptureKit needs a window-server (CGS) connection,
// which a plain CLI tool lacks. Initializing NSApplication establishes it.
let nsApp = NSApplication.shared
nsApp.setActivationPolicy(.accessory)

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

// --- Resolve capture target (display / area / window) -----------------------

var contentDisplays: [SCDisplay] = []
var contentWindows: [SCWindow] = []
let contentSem = DispatchSemaphore(value: 0)
SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { content, error in
    if let content {
        contentDisplays = content.displays
        contentWindows = content.windows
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

switch mode {
case "display", "area":
    guard args.count >= 4, let did = UInt32(args[3]) else {
        fail("usage: capture <dir> \(mode) <displayID> ...")
    }
    guard let display = contentDisplays.first(where: { $0.displayID == did }) ?? contentDisplays.first else {
        fail("no capturable display found (screen recording permission?)")
    }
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
if audioInput != nil {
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
if audioInput != nil {
    let audioQueue = DispatchQueue(label: "capture.audio")
    do {
        try stream.addStreamOutput(output, type: .audio, sampleHandlerQueue: audioQueue)
    } catch {
        // Non-fatal: keep recording video even if audio can't attach.
        FileHandle.standardError.write(("audio output failed: \(error.localizedDescription)\n").data(using: .utf8)!)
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
        eventLog.write(String(format: #"{"type":"key","t":%.4f}"#, t))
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

    writerInput.markAsFinished()
    audioInput?.markAsFinished()
    let finishSem = DispatchSemaphore(value: 0)
    writer.finishWriting { finishSem.signal() }
    finishSem.wait()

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
