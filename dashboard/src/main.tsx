import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource-variable/inter/index.css'
import '@mantine/core/styles.css'
import '@mantine/charts/styles.css'
import '@mantine/dropzone/styles.css'
import 'mantine-datatable/styles.css'
import './theme.css'
import { themeFor } from './theme'
import { AppearanceProvider } from './theme/appearance'
import App from './App.tsx'

const queryClient = new QueryClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppearanceProvider>
      {(resolved) => (
        // Night is a dark scheme for Mantine; its warm palette comes from the
        // --jp-* tokens selected by <html data-jp-theme>
        <MantineProvider theme={themeFor(resolved)} forceColorScheme={resolved === 'light' ? 'light' : 'dark'}>
          <QueryClientProvider client={queryClient}>
            <App />
          </QueryClientProvider>
        </MantineProvider>
      )}
    </AppearanceProvider>
  </StrictMode>,
)

// installable app (PWA): only in production builds — a dev service worker
// would cache Vite's modules and fight hot reload
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // no offline shell; the app still works online
    })
  })
}
