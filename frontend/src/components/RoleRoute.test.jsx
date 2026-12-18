// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import RoleRoute from './RoleRoute.jsx'

afterEach(cleanup)
const roles = ['CUSTOMER', 'PRODUCT_MANAGER', 'SALES_MANAGER', 'SUPPORT_AGENT']
function Login() {
  const location = useLocation()
  return <p>Login return: {location.state?.returnTo}</p>
}
function Boundary({ account, allowed }) {
  return <MemoryRouter initialEntries={['/protected?tab=one']}><Routes>
    <Route path="/protected" element={<RoleRoute account={account} roles={allowed}><h1>Protected content</h1></RoleRoute>} />
    <Route path="/login" element={<Login />} />
  </Routes></MemoryRouter>
}

it('waits for session resolution and redirects guests with their original destination', () => {
  const view = render(<Boundary allowed={roles} />)
  expect(screen.getByRole('status')).toHaveTextContent('Checking your session')
  expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  view.rerender(<Boundary account={null} allowed={roles} />)
  expect(screen.getByText('Login return: /protected?tab=one')).toBeInTheDocument()
})

it('enforces the complete four-role screen matrix and denies unknown roles', () => {
  for (const role of [...roles, 'ADMIN', undefined]) {
    for (const allowed of roles) {
      render(<Boundary account={{ id: 1, role }} allowed={[allowed]} />)
      if (role === allowed) expect(screen.getByRole('heading')).toHaveTextContent('Protected content')
      else {
        expect(screen.getByRole('alert')).toHaveTextContent('cannot access')
        expect(screen.queryByRole('heading')).not.toBeInTheDocument()
      }
      cleanup()
    }
  }
})

it('removes protected content when the active account loses its role', () => {
  const view = render(<Boundary account={{ id: 1, role: 'PRODUCT_MANAGER' }} allowed={['PRODUCT_MANAGER']} />)
  expect(screen.getByRole('heading')).toBeInTheDocument()
  view.rerender(<Boundary account={{ id: 1, role: 'CUSTOMER' }} allowed={['PRODUCT_MANAGER']} />)
  expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toBeInTheDocument()
})
