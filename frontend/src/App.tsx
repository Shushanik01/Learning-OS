import { useState } from 'react'
import { Provider } from 'react-redux'
import { RouterProvider } from 'react-router/dom'
import { createAppRouter } from './app/router.tsx'
import { store } from './app/store.ts'

function App() {
  // Created once per mount so the router is not rebuilt on re-render.
  const [router] = useState(createAppRouter)

  return (
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>
  )
}

export default App
