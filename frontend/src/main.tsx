import './desktop/platform'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { DesktopRoot } from './desktop/DesktopRoot'
import { LocaleProvider } from './locale'
import { ThemeProvider } from './layout/Theme'
import { ChiefProvider } from './bots/ChiefContext'
import { AccentColour } from './layout/Accent'
import { setPlatform } from './platform'
import '@fontsource-variable/inter/wght.css'
import './styles/app.css'

const { desktop } = window, root = createRoot(document.getElementById('root')!)
const render = () => root.render(<LocaleProvider><ThemeProvider><ChiefProvider><AccentColour />{desktop ? <DesktopRoot desktop={desktop} /> : <App />}</ChiefProvider></ThemeProvider></LocaleProvider>)
if (desktop) void desktop.configuration().then(({ language }) => { setPlatform({ systemLanguage: language }); render() }, render)
else render()
