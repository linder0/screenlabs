export default function EditorHome(): React.JSX.Element {
  return (
    <div className="editor-home">
      <h1 className="wordmark">Screen Studio Dupe</h1>
      <p className="tagline">An opinionated cinematography engine for UI.</p>
      <div className="home-hint">
        <p>Use the floating recorder to capture your screen.</p>
        <p className="home-sub">
          Press <kbd>⌘N</kbd> or choose <strong>Record ▸ New Recording</strong> to bring it back.
        </p>
      </div>
    </div>
  )
}
