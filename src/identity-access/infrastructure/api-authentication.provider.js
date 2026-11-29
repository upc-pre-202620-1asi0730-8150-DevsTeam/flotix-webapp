import { http } from '@/shared/infrastructure/http-client.js'
import { Session } from '@/shared/infrastructure/session.js'
import { UserRole } from '../domain/model/value-objects/user-role.js'
import { decodeGoogleIdToken, requestGoogleIdToken } from './google-auth.service.js'

const normalizeEmail = (email) => email.trim().toLowerCase()

export class ApiAuthenticationProvider {
  async signIn({ email, password }) {
    const authUser = await this._createToken(email, password)
    Session.set({ token: authUser.token, authUserId: authUser.id }, false)

    try {
      const profile = await this._findProfileByEmail(email)
      return this._sessionUser(authUser, profile)
    } catch (error) {
      Session.clear()
      throw error
    }
  }

  async register(profile) {
    const email = normalizeEmail(profile.email)
    let authUser

    try {
      await http.post('users', { username: email, password: profile.password })
    } catch (error) {
      if (error.status !== 409) throw error

      authUser = await this._createToken(email, profile.password)
      Session.set({ token: authUser.token, authUserId: authUser.id }, false)
      let existingProfile
      try {
        existingProfile = await this._findProfileByEmail(email)
      } catch (lookupError) {
        Session.clear()
        throw lookupError
      }
      if (existingProfile) {
        Session.clear()
        throw new Error('auth.errors.emailTaken')
      }
    }

    if (!authUser) {
      authUser = await this._createToken(email, profile.password)
      Session.set({ token: authUser.token, authUserId: authUser.id }, false)
    }

    try {
      const { data } = await http.post('profiles', {
        firstName: profile.firstName.trim(),
        lastName: profile.lastName.trim(),
        email,
        role: profile.role,
        ...(profile.plan
          ? { plan: profile.plan, paymentCardLast4: profile.cardLast4, paymentCardExpiry: profile.cardExpiry }
          : {})
      })
      return this._sessionUser(authUser, data)
    } catch (error) {
      Session.clear()
      throw error
    }
  }

  /**
   * Reads the Google credential (without creating anything) to determine whether the email already
   * has a Flotix profile. The caller uses this to ask for the role only when it is actually needed.
   */
  async inspectGoogleSignIn({ idToken } = {}) {
    const credential = idToken || (await requestGoogleIdToken())
    const claims = decodeGoogleIdToken(credential)
    const email = normalizeEmail(claims.email ?? '')

    if (!email) throw new Error('auth.errors.googleEmailMissing')

    return {
      idToken: credential,
      email,
      firstName: String(claims.given_name ?? '').trim(),
      lastName: String(claims.family_name ?? '').trim(),
      picture: String(claims.picture ?? '').trim(),
      exp: Number(claims.exp ?? 0) || null,
      profile: await this._findProfileByEmail(email)
    }
  }

  async signInWithGoogle({ idToken, role, plan, cardLast4 = null, cardExpiry = null } = {}) {
    const credential = idToken || (await requestGoogleIdToken())
    let authUser

    try {
      // Refuse to create a profile without an explicitly chosen role (and plan, for owners),
      // before calling the API.
      const inspection = await this.inspectGoogleSignIn({ idToken: credential })
      if (!inspection.profile) {
        if (!Object.values(UserRole).includes(role)) {
          throw new Error('auth.errors.googleRoleRequired')
        }
        if (role === UserRole.OWNER && !plan) {
          throw new Error('auth.errors.ownerPlanRequired')
        }
      }

      const { data } = await http.post('tokens/google', { idToken: credential })
      authUser = data
      Session.set({ token: authUser.token, authUserId: authUser.id }, false)

      let profile = await this._findProfileByEmail(authUser.email ?? '')
      if (!profile) {
        const created = await http.post('profiles', {
          firstName: (authUser.firstName || inspection.firstName || 'Google').slice(0, 50),
          lastName: (authUser.lastName || inspection.lastName || '-').slice(0, 50),
          email: normalizeEmail(authUser.email ?? ''),
          role,
          ...(role === UserRole.OWNER && plan
            ? {
                plan,
                ...(cardLast4 ? { paymentCardLast4: cardLast4 } : {}),
                ...(cardExpiry ? { paymentCardExpiry: cardExpiry } : {})
              }
            : {})
        })
        profile = created.data
      }

      return this._sessionUser(authUser, profile)
    } catch (error) {
      Session.clear()
      throw error
    }
  }

  async _createToken(email, password) {
    const { data } = await http.post('tokens', {
      username: normalizeEmail(email),
      password
    })
    return data
  }

  async _findProfileByEmail(email) {
    const { data: profiles } = await http.get('profiles')
    const normalizedEmail = normalizeEmail(email)
    return profiles.find((profile) => normalizeEmail(profile.email) === normalizedEmail) ?? null
  }

  _sessionUser(authUser, profile) {
    if (!profile) throw new Error('auth.errors.profileNotFound')

    const user = {
      id: profile.id,
      authUserId: authUser.id,
      ownerId: authUser.ownerId ?? null,
      name: profile.fullName,
      email: profile.email,
      role: profile.role,
      token: authUser.token,
      subscription: profile.plan
        ? {
            planId: String(profile.plan).toLowerCase(),
            priceMonthly: profile.planPriceMonthly,
            startedAt: profile.planStartedAt,
            renewsAt: profile.planRenewsAt,
            cardLast4: profile.paymentCardLast4,
            cardExpiry: profile.paymentCardExpiry
          }
        : null
    }
    return user
  }
}
