import { useEffect, useRef, useState } from 'react'
import type { ProjectMeta, RecordingMeta } from '@shared/types'
import EditScreen from './screens/EditScreen'
import EditorHome from './screens/EditorHome'
import RecorderWidget from './screens/RecorderWidget'
import AreaOverlay from './screens/AreaOverlay'
import WindowPickOverlay from './screens/WindowPickOverlay'
import NotchHud from './screens/NotchHud'

export default function App({ route }: { route: string }): React.JSX.Element {
  if (route === 'widget') return <RecorderWidget />
  if (route === 'overlay') return <AreaOverlay />
  if (route === 'winpick') return <WindowPickOverlay />
  if (route === 'notch') return <NotchHud />
  return <EditorApp />
}

function EditorApp(): React.JSX.Element {
  const [project, setProject] = useState<ProjectMeta | null>(null)
  const projectRef = useRef(project)
  projectRef.current = project

  // Home stays sandwiched between the menu bar and Dock; only the project
  // editor may enter a native fullscreen Space.
  useEffect(() => {
    window.editorEvents.setFullscreenAllowed(project !== null)
  }, [project])

  // A finished recording lands here only when no project is open (EditScreen
  // appends it to the open project itself); wrap it in a fresh project.
  useEffect(
    () =>
      window.editorEvents.onRecordingLoaded((meta) => {
        if (projectRef.current) return
        void window.projects
          .openForRecording((meta as RecordingMeta).folder)
          .then(setProject)
          .catch((err) => console.error('failed to open project from recording', err))
      }),
    []
  )

  // Navigation requests from the notch HUD's project dropdown.
  useEffect(() => {
    const offProject = window.editorEvents.onOpenProject((folder) => {
      if (projectRef.current?.folder === folder) return
      void window.projects
        .open(folder)
        .then((meta) => {
          if (meta) setProject(meta)
        })
        .catch((err) => console.error('failed to open project', err))
    })
    const offHome = window.editorEvents.onOpenHome(() => setProject(null))
    return () => {
      offProject()
      offHome()
    }
  }, [])

  return (
    <div className="flex h-full flex-col">
      {project ? (
        <EditScreen key={project.folder} project={project} onBack={() => setProject(null)} />
      ) : (
        <EditorHome onOpen={setProject} />
      )}
    </div>
  )
}
