import { Session } from '@/shared/infrastructure/session.js'
import { LocalPreviewAuthenticationProvider } from '../infrastructure/local-preview-authentication.provider.js'
import { ApiAuthenticationProvider } from '../infrastructure/api-authentication.provider.js'

export const AUTH_PREVIEW_ENABLED = import.meta.env.DEV && import.meta.env.VITE_AUTH_PREVIEW === 'true'
const PROFILE_OVERRIDES_KEY = 'flotix:identity-access.profile-overrides.v1'

function normalizeKey(user) {
  const email = String(user?.email ?? '').trim().toLowerCase()
  return email || String(user?.id ?? '')
}

function readProfileOverrides() {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_OVERRIDES_KEY) ?? '{}') || {}
  } catch {
    return {}
  }
}

function writeProfileOverrides(map) {
  try {
    localStorage.setItem(PROFILE_OVERRIDES_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage quota errors in private browsing modes.
  }
}

function applyProfileOverrides(user) {
  if (!user) return user
  const key = normalizeKey(user)
  const saved = key ? readProfileOverrides()[key] : null
  if (!saved) return user
  return {
    ...user,
    ...(saved.name ? { name: saved.name } : {}),
    ...(saved.companyName !== undefined ? { companyName: saved.companyName } : {}),
    ...(saved.workshopName !== undefined ? { workshopName: saved.workshopName } : {})
  }
}

export class UserAuthentication {
  constructor(provider = new ApiAuthenticationProvider()) {
    this.provider = provider
    this.localProvider = new LocalPreviewAuthenticationProvider()
  }

  async signIn(email, password, remember = true) {
    const user = applyProfileOverrides(await this._authenticate('signIn', { email, password, remember }))
    Session.set(user, remember)
    return user
  }

  async register(profile) {
    const rawUser = await this._authenticate('register', profile)
    const user = applyProfileOverrides({
      ...rawUser,
      ...(profile.companyName?.trim() ? { companyName: profile.companyName.trim() } : {}),
      ...(profile.workshopName?.trim() ? { workshopName: profile.workshopName.trim() } : {})
    })
    Session.set(user)
    return user
  }

  async _authenticate(action, payload) {
    try {
      return await this.provider[action](payload)
    } catch (error) {
      const apiUnavailable = error.status === 0
      if (!import.meta.env.DEV || !(this.provider instanceof ApiAuthenticationProvider) || !apiUnavailable) {
        throw error
      }
      return this.localProvider[action](payload)
    }
  }

  currentUser() {
    return Session.get()
  }

  signOut() {
    Session.clear()
  }

  async inspectGoogleSignIn(options = {}) {
    if (typeof this.provider.inspectGoogleSignIn !== 'function') {
      throw new Error('auth.errors.googleUnavailable')
    }
    return this.provider.inspectGoogleSignIn(options)
  }

  async signInWithGoogle(options = {}) {
    // Google auth must never silently fall back to a demo profile: surface the API error instead.
    const user = applyProfileOverrides(await this.provider.signInWithGoogle(options))
    Session.set(user)
    return user
  }

  async requestPasswordReset(email) {
    if (typeof this.provider.requestPasswordReset !== 'function') {
      throw new Error('auth.errors.passwordResetUnavailable')
    }
    return this.provider.requestPasswordReset({ email })
  }

  async confirmPasswordReset(token, newPassword) {
    if (typeof this.provider.confirmPasswordReset !== 'function') {
      throw new Error('auth.errors.passwordResetUnavailable')
    }
    return this.provider.confirmPasswordReset({ token, newPassword })
  }

  enterPreview(role) {
    if (typeof this.provider.enterPreview !== 'function') throw new Error('auth.errors.previewUnavailable')
    const user = applyProfileOverrides(this.provider.enterPreview(role))
    Session.set(user)
    return user
  }

  updateProfile(userId, patch = {}) {
    const current = Session.get()
    if (!current) throw new Error('auth.errors.profileNotFound')

    const nextName = String(patch.name ?? '').trim() || current.name
    const nextCompany = patch.companyName !== undefined ? String(patch.companyName).trim() || null : current.companyName ?? null
    const nextWorkshop = patch.workshopName !== undefined ? String(patch.workshopName).trim() || null : current.workshopName ?? null

    const updated = {
      ...current,
      name: nextName,
      companyName: nextCompany,
      workshopName: nextWorkshop
    }

    const key = normalizeKey(current)
    if (key) {
      const overrides = readProfileOverrides()
      overrides[key] = {
        name: nextName,
        companyName: nextCompany,
        workshopName: nextWorkshop
      }
      writeProfileOverrides(overrides)
    }

    if (this.localProvider?.repository?.getById(userId ?? current.id)) {
      this.localProvider.repository.update(userId ?? current.id, {
        name: nextName,
        companyName: nextCompany,
        workshopName: nextWorkshop
      })
    }

    Session.set(updated, Session.isRemembered())
    return updated
  }
}

export const identityService = new UserAuthentication(
  AUTH_PREVIEW_ENABLED ? new LocalPreviewAuthenticationProvider() : new ApiAuthenticationProvider()
)

export function configureAuthenticationProvider(provider) {
  const methods = ['signIn', 'register', 'signInWithGoogle']
  if (!provider || methods.some((method) => typeof provider[method] !== 'function')) {
    throw new TypeError('Authentication provider must implement signIn, register and signInWithGoogle.')
  }
  identityService.provider = provider
}
