import { createHashRouter, Navigate, Outlet } from 'react-router-dom'
import { LoginPage } from '@/features/login/LoginPage'
import { AppLayout } from './AppLayout'
import { AuthGuard } from './auth'
import { LEGACY_REDIRECTS } from './legacyRedirects'
import { AdminRoute, OfficeRoute } from './gatedRoutes'
import { RouteError } from './RouteError'
import { RoleGuard, UnknownRoute } from './RoleGuard'

export const router = createHashRouter([
  { path: '/login', element: <LoginPage />, errorElement: <RouteError /> },
  {
    path: '/reset-password',
    lazy: async () => ({
      Component: (await import('@/features/login/ResetPasswordPage')).ResetPasswordPage,
    }),
  },
  {
    element: (
      <AuthGuard>
        <AppLayout>
          <RoleGuard>
            <Outlet />
          </RoleGuard>
        </AppLayout>
      </AuthGuard>
    ),
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <OfficeRoute />, errorElement: <RouteError /> },
      {
        path: '/org',
        lazy: async () => ({
          Component: (await import('@/features/org/OrgPage')).OrgPage,
        }),
      },
      {
        path: '/queue',
        lazy: async () => ({
          Component: (await import('@/features/queue/QueuePage')).QueuePage,
        }),
      },
      {
        path: '/activity',
        lazy: async () => ({
          Component: (await import('@/features/activity/ActivityPage')).ActivityPage,
        }),
      },
      {
        path: '/wardrobe',
        lazy: async () => ({
          Component: (await import('@/features/wardrobe/WardrobePage')).WardrobePage,
        }),
      },
      // Quản trị (P10, R1): boss only.
      { path: '/admin', element: <AdminRoute />, errorElement: <RouteError /> },
      {
        path: '/settings',
        lazy: async () => ({
          Component: (await import('@/features/settings/SettingsPage')).SettingsPage,
        }),
      },
      // Dev and debug builds only: every pose of the placeholder people.
      ...(import.meta.env.DEV || import.meta.env.VITE_DEBUG
        ? [
            {
              path: '/dev/people',
              lazy: async () => ({
                Component: (await import('@/scene/dev/PosePage')).PosePage,
              }),
            },
          ]
        : []),
      {
        path: '/credits',
        lazy: async () => ({
          Component: (await import('@/features/credits/CreditsPage')).CreditsPage,
        }),
      },
      // P11-T07: the old MVP screens are gone. Their hashes land on the screen that replaced them.
      ...LEGACY_REDIRECTS.map(({ from, to }) => ({
        path: from,
        element: <Navigate to={to} replace />,
      })),
      // Frozen Library (P11 D2): only routed when real media is being tested.
      ...(import.meta.env.VITE_FEATURE_LIBRARY === '1'
        ? [
            {
              path: '/library',
              lazy: async () => ({
                Component: (await import('@/features/library/LibraryPage')).LibraryPage,
              }),
            },
          ]
        : []),
      // Unknown hash (typo, or a dev-only route on the production build): go to the role's home.
      { path: '*', element: <UnknownRoute /> },
    ],
  },
])
