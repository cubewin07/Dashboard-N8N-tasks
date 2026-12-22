import { lazy, Suspense, type ReactNode } from 'react'
import { ListSkeleton } from '@/components'
import { useI18n } from '@/i18n'
import { useAuth } from './auth'
import { can } from './roles'
import { UnknownRoute } from './RoleGuard'

// Each page is downloaded on first render, so a stylist session never fetches
// the 3D office chunk or the admin screens.
const OfficePage = lazy(async () => ({
  default: (await import('@/features/office/OfficePage')).OfficePage,
}))
const AdminPage = lazy(async () => ({
  default: (await import('@/features/admin/AdminPage')).AdminPage,
}))

/**
 * Who may open a page is decided on every render: the router's own `lazy()` runs
 * once, possibly before anyone has signed in, and keeps whatever it returned.
 */
function Gated({ area, children }: { area: Parameters<typeof can>[1]; children: ReactNode }) {
  const { session } = useAuth()
  const { t } = useI18n()
  if (!can(session?.role, area)) return <UnknownRoute />
  return <Suspense fallback={<ListSkeleton label={t.common.loadingPage} />}>{children}</Suspense>
}

export function OfficeRoute() {
  return (
    <Gated area="office">
      <OfficePage />
    </Gated>
  )
}

export function AdminRoute() {
  return (
    <Gated area="admin">
      <AdminPage />
    </Gated>
  )
}
