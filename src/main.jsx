import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { installPermPin } from './utils/installPermPin'

// Route pin-capable API calls through the global owner-PIN gate before any
// screen can call them — the wrapped thunk retries with the entered PIN.
installPermPin()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
