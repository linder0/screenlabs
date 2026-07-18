import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

const route = window.location.hash.replace('#', '')
if (route === 'widget' || route === 'overlay' || route === 'winpick' || route === 'notch') {
  document.body.classList.add('transparent-window')
  document.documentElement.classList.add('transparent-window')
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App route={route} />
  </React.StrictMode>
)
