import { createRouter, createWebHistory } from 'vue-router'
import { Session } from '@/shared/infrastructure/session.js'
import { UserRole } from '@/identity-access/domain/model/value-objects/user-role.js'

const MainLayout = () => import('@/platform/presentation/layouts/app-layout.vue')

const ALL_ROLES = [UserRole.OWNER, UserRole.DRIVER, UserRole.MECHANIC]

const routes = [
  { path: '/', redirect: () => (Session.get() ? '/dashboard' : '/login') },
  { path: '/login', name: 'login', meta: { guestOnly: true }, component: () => import('@/identity-access/presentation/views/login.vue') },
  { path: '/register', name: 'register', meta: { guestOnly: true }, component: () => import('@/identity-access/presentation/views/register.vue') },
  { path: '/forgot-password', name: 'forgot-password', meta: { guestOnly: true }, component: () => import('@/identity-access/presentation/views/password-recovery.vue') },
  { path: '/reset-password', name: 'reset-password', meta: { guestOnly: true }, component: () => import('@/identity-access/presentation/views/password-recovery.vue') },
  {
    path: '/',
    component: MainLayout,
    meta: { requiresSession: true },
    children: [
      { path: 'dashboard', name: 'dashboard', meta: { roles: ALL_ROLES }, component: () => import('@/platform/presentation/views/role-dashboard.vue') },
      { path: 'fleet-management', name: 'fleet', meta: { roles: [UserRole.OWNER] }, component: () => import('@/fleet-management/presentation/views/fleet-list.vue') },
      { path: 'fleet-management/new', name: 'fleet-management-new', meta: { roles: [UserRole.OWNER] }, component: () => import('@/fleet-management/presentation/views/vehicle-registration-form.vue') },
      { path: 'fleet-management/:id/edit', name: 'fleet-management-edit', meta: { roles: [UserRole.OWNER] }, component: () => import('@/fleet-management/presentation/views/vehicle-registration-form.vue') },
      { path: 'drivers', name: 'drivers', meta: { roles: [UserRole.OWNER] }, component: () => import('@/fleet-management/presentation/views/drivers-list.vue') },
      { path: 'fuel', name: 'fuel', meta: { roles: [UserRole.OWNER, UserRole.DRIVER] }, component: () => import('@/fuel-control/presentation/views/fuel-list.vue') },
      { path: 'fuel/new', name: 'fuel-new', meta: { roles: [UserRole.OWNER, UserRole.DRIVER] }, component: () => import('@/fuel-control/presentation/views/fuel-form.vue') },
      { path: 'maintenance', name: 'maintenance', meta: { roles: [UserRole.OWNER, UserRole.MECHANIC] }, component: () => import('@/maintenance/presentation/views/maintenance-list.view.vue') },
      { path: 'maintenance/new', name: 'maintenance-new', meta: { roles: [UserRole.OWNER] }, component: () => import('@/maintenance/presentation/views/maintenance-request-form.view.vue') },
      { path: 'maintenance/:id/quote', name: 'maintenance-quote', meta: { roles: [UserRole.MECHANIC] }, component: () => import('@/maintenance/presentation/views/maintenance-quote-form.view.vue') },
      { path: 'workshops', name: 'workshops', meta: { roles: [UserRole.OWNER] }, component: () => import('@/maintenance/presentation/views/workshops-list.view.vue') },
      { path: 'workshops/:id/request', name: 'workshops-request', meta: { roles: [UserRole.OWNER] }, component: () => import('@/maintenance/presentation/views/workshop-request-form.view.vue') },
      { path: 'incidents', name: 'incidents', meta: { roles: [UserRole.OWNER, UserRole.DRIVER] }, component: () => import('@/incidents/presentation/views/incident-list.vue') },
      { path: 'incidents/new', name: 'incidents-new', meta: { roles: [UserRole.OWNER, UserRole.DRIVER] }, component: () => import('@/incidents/presentation/views/incident-report-form.vue') },
      { path: 'tracking', name: 'tracking', meta: { roles: [UserRole.OWNER] }, component: () => import('@/tracking/presentation/views/tracking-dashboard.vue') },
      { path: 'alerts', name: 'alerts', meta: { roles: ALL_ROLES }, component: () => import('@/alerts/presentation/views/alerts-list.view.vue') },
      { path: 'commerce', name: 'commerce', meta: { roles: [UserRole.OWNER] }, component: () => import('@/iot-commerce/presentation/views/commerce-store.view.vue') },
      { path: 'reports', name: 'reports', meta: { roles: [UserRole.OWNER] }, component: () => import('@/analytics/presentation/views/analytics-dashboard.view.vue') },
      { path: 'settings', name: 'settings', meta: { roles: ALL_ROLES }, component: () => import('@/platform/presentation/views/settings.vue') }
    ]
  },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('@/platform/presentation/views/not-found.vue') }
]

const app_router = createRouter({
  history: createWebHistory(),
  routes
})

app_router.beforeEach((to) => {
  const session = Session.get()
  const hasSession = Boolean(session)
  if (to.matched.some((record) => record.meta.requiresSession) && !hasSession) {
    return { name: 'login' }
  }
  if (to.matched.some((record) => record.meta.guestOnly) && hasSession) {
    return { name: 'dashboard' }
  }
  const allowedRoles = to.matched.find((record) => Array.isArray(record.meta?.roles))?.meta.roles
  if (hasSession && allowedRoles && !allowedRoles.includes(session.role)) {
    return { name: 'dashboard' }
  }
  return true
})

export default app_router
