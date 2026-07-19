import { app, Menu, shell, type MenuItemConstructorOptions } from 'electron'

interface MenuActions {
  newRecording: () => void
  newWindow: () => void
  undo: () => void
  redo: () => void
  /** Cut/Copy/Duplicate the selected timeline clip (renderer falls back to
   * native text editing when a text field has focus). */
  clipboard: (action: 'cut' | 'copy' | 'duplicate') => void
  startExport: () => void
  hasEditor: () => boolean
  /** Whether the top-of-screen notch HUD pill is currently enabled. */
  isNotchEnabled: () => boolean
  /** Show/hide the notch HUD pill. */
  setNotchEnabled: (on: boolean) => void
}

export function buildMenu(actions: MenuActions): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'New Recording…',
          accelerator: 'CmdOrCtrl+N',
          click: () => actions.newRecording()
        },
        {
          label: 'New Window',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => actions.newWindow()
        },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => actions.undo()
        },
        {
          label: 'Redo',
          accelerator: 'CmdOrCtrl+Shift+Z',
          click: () => actions.redo()
        },
        { type: 'separator' },
        // Cut/Copy are custom: the native roles no-op without a DOM selection,
        // so they could never reach the selected timeline clip. The renderer
        // falls back to native text editing when a text field has focus.
        {
          label: 'Cut',
          accelerator: 'CmdOrCtrl+X',
          click: () => actions.clipboard('cut')
        },
        {
          label: 'Copy',
          accelerator: 'CmdOrCtrl+C',
          click: () => actions.clipboard('copy')
        },
        // Paste stays native: it always fires the DOM paste event, which the
        // renderer routes to clip paste or media import based on the clipboard.
        { role: 'paste' },
        {
          label: 'Duplicate',
          accelerator: 'CmdOrCtrl+D',
          click: () => actions.clipboard('duplicate')
        },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'Record',
      submenu: [
        {
          label: 'New Recording…',
          accelerator: 'Ctrl+Cmd+Return',
          click: () => actions.newRecording()
        },
        { type: 'separator' },
        {
          label: 'Stop Recording',
          accelerator: 'CmdOrCtrl+Shift+2',
          enabled: false
        }
      ]
    },
    {
      label: 'Export',
      submenu: [
        {
          label: 'Export MP4…',
          accelerator: 'CmdOrCtrl+E',
          click: () => actions.startExport()
        }
      ]
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Show Notch Pill',
          type: 'checkbox',
          checked: actions.isNotchEnabled(),
          click: (item) => actions.setNotchEnabled(item.checked)
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      role: 'window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { role: 'front' }
      ]
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'Screen Studio (inspiration)',
          click: () => shell.openExternal('https://screen.studio')
        }
      ]
    }
  ]

  return Menu.buildFromTemplate(template)
}
