import { useEffect, useState } from 'react'
import type { RecordingMeta } from '@shared/types'
import EditScreen from './screens/EditScreen'
import EditorHome from './screens/EditorHome'
import RecorderWidget from './screens/RecorderWidget'
import AreaOverlay from './screens/AreaOverlay'

export default function App({ route }: { route: string }): React.JSX.Element {
  if (route === 'widget') return <RecorderWidget />
  if (route === 'overlay') return <AreaOverlay />
  return <EditorApp />
}

function EditorApp(): React.JSX.Element {
  const [recording, setRecording] = useState<RecordingMeta | null>(null)

  useEffect(() => window.editorEvents.onRecordingLoaded((meta) => setRecording(meta)), [])

  return (
    <div className="app">
      <div className="titlebar" />
      {recording ? (
        <EditScreen meta={recording} onBack={() => setRecording(null)} />
      ) : (
        <EditorHome />
      )}
    </div>
  )
}
