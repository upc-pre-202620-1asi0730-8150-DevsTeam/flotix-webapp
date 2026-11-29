const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
const SCRIPT_ID = 'google-identity-services'
const SCRIPT_URL = 'https://accounts.google.com/gsi/client'

export const GOOGLE_AUTH_ENABLED = Boolean(GOOGLE_CLIENT_ID)

let initialization = null
let credentialHandler = null

function receiveCredential(response) {
  const handler = credentialHandler
  credentialHandler = null
  if (handler && response?.credential) handler(response.credential)
}

function loadGoogleScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve(window.google.accounts.id)
      return
    }

    const fail = () => reject(new Error('auth.errors.googleUnavailable'))
    const ready = () =>
      window.google?.accounts?.id ? resolve(window.google.accounts.id) : fail()

    const existing = document.getElementById(SCRIPT_ID)
    if (existing) {
      existing.addEventListener('load', ready, { once: true })
      existing.addEventListener('error', fail, { once: true })
      return
    }

    const script = document.createElement('script')
    script.id = SCRIPT_ID
    script.src = SCRIPT_URL
    script.async = true
    script.defer = true
    script.onload = ready
    script.onerror = fail
    document.head.appendChild(script)
  })
}

/** Initializes Google Identity Services once and shares a single credential callback. */
export function initializeGoogleIdentity() {
  if (!GOOGLE_AUTH_ENABLED) return Promise.reject(new Error('auth.errors.googleNotConfigured'))
  if (!initialization) {
    initialization = loadGoogleScript()
      .then((identity) => {
        identity.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: receiveCredential,
          auto_select: false,
          cancel_on_tap_outside: true
        })
        return identity
      })
      .catch((error) => {
        initialization = null
        throw error
      })
  }
  return initialization
}

/** Renders Google's official account chooser button inside the given container. */
export async function renderGoogleButton(container, { text = 'signin_with', onCredential }) {
  const identity = await initializeGoogleIdentity()
  credentialHandler = onCredential
  container.replaceChildren()
  identity.renderButton(container, {
    theme: 'outline',
    size: 'large',
    shape: 'rect',
    text,
    width: Math.max(container.clientWidth || 320, 200)
  })
}

/**
 * Decodes the payload of a Google ID token for local lookups only.
 * The token is always verified again by the backend before any account is created.
 */
export function decodeGoogleIdToken(idToken) {
  const segments = String(idToken ?? '').split('.')
  if (segments.length !== 3) throw new Error('auth.errors.googleInvalidCredential')

  const base64 = segments[1].replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  try {
    const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error('auth.errors.googleInvalidCredential')
  }
}

/** Disables Google automatic account selection so the user can choose a different account. */
export function disableGoogleAutoSelect() {
  try {
    window.google?.accounts?.id?.disableAutoSelect?.()
  } catch {
    /* ignore */
  }
}

/** Opens Google One Tap when there is no rendered button (e.g. local preview mode). */
export async function requestGoogleIdToken() {
  const identity = await initializeGoogleIdentity()
  return new Promise((resolve, reject) => {
    credentialHandler = resolve
    identity.prompt((notification) => {
      if (notification.isNotDisplayed() || notification.isSkippedMoment() || notification.isDismissedMoment()) {
        credentialHandler = null
        reject(new Error('auth.errors.googleUnavailable'))
      }
    })
  })
}
