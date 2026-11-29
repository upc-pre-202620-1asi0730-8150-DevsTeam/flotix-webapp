const STORAGE_KEY = 'flotix:google-onboarding.v1'
const EXPIRY_BUFFER_SECONDS = 60

function isExpired(exp) {
  if (!exp) return false
  return Date.now() / 1000 >= Number(exp) - EXPIRY_BUFFER_SECONDS
}

/**
 * Temporarily keeps a verified Google credential and onboarding choices in sessionStorage
 * so reloading the page does not discard the user's progress before creating their profile.
 * Payment card details are never stored here.
 */
export const googleOnboardingStorage = {
  load() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY)
      if (!raw) return null
      const state = JSON.parse(raw)
      if (!state?.email || !state?.idToken || isExpired(state.exp)) {
        this.clear()
        return null
      }
      return state
    } catch {
      this.clear()
      return null
    }
  },
  save(state) {
    if (!state?.email || !state?.idToken) return
    const safeState = {
      idToken: state.idToken,
      email: state.email,
      firstName: state.firstName ?? '',
      lastName: state.lastName ?? '',
      picture: state.picture ?? '',
      exp: state.exp ?? null,
      role: state.role ?? null,
      planId: state.planId ?? null,
      step: state.step === 'payment' ? 'payment' : 'role',
      origin: state.origin === 'register' ? 'register' : 'login',
      fromLogin: Boolean(state.fromLogin)
    }
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(safeState))
    } catch {
      /* ignore storage quota errors */
    }
  },
  patch(changes) {
    const current = this.load()
    if (!current) return
    this.save({ ...current, ...changes })
  },
  clear() {
    try {
      sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }
}
