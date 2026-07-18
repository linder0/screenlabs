import { app, Menu, shell, type MenuItemConstructorOptions } from 'electron'

interface MenuActions {
  newRecording: () => void
  newWindow: () => void
  undo: () => void
  redo: () => void
  startExport: () => void
  hasEditor: () => boolean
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
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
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
