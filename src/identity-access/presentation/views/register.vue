<script setup>
import { ref, computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '../stores/session.store.js'
import { UserRole } from '../../domain/model/value-objects/user-role.js'
import { PLAN_CATALOG, findPlan } from '../../domain/model/value-objects/subscription-plan.js'
import { subscriptionService } from '../../application/subscription.service.js'
import { GOOGLE_AUTH_ENABLED } from '../../infrastructure/google-auth.service.js'
import { googleOnboardingStorage } from '../../infrastructure/google-onboarding-storage.js'
import AuthShell from '../components/auth-shell.component.vue'
import GoogleSignInButton from '../components/google-sign-in-button.component.vue'
import GoogleOnboarding from '../components/google-onboarding.component.vue'
import LegalDocumentModal from '../components/legal-document-modal.component.vue'

const router = useRouter()
const route = useRoute()
const { t } = useI18n()
const session = useSessionStore()

const googleEnabled = ref(GOOGLE_AUTH_ENABLED)
const savedGoogleState = googleOnboardingStorage.load()
const googleRolePrompt = ref(savedGoogleState)
const googleBusy = ref(false)
const legalModalOpen = ref(false)
const legalDocument = ref('terms')
const showPassword = ref(false)
const error = ref('')

// The URL may carry a selected plan (e.g. from the pricing section); only an owner account can use it.
const requestedPlan = computed(() => findPlan(route.query.plan))
const plans = Object.values(PLAN_CATALOG)
const roles = Object.values(UserRole)

// Email sign-up steps: 'credentials' (Google or email) -> 'profile' (role/plan) -> 'payment' (owners only)
const step = ref('credentials')
const paying = ref(false)
const card = ref({ holder: '', number: '', expiry: '', cvv: '' })

const currentDate = new Date()
const minLicenseExpiry = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${String(currentDate.getDate()).padStart(2, '0')}`

function explicitRoleFromQuery(value) {
  const role = String(value ?? '').toLowerCase()
  return roles.find((candidate) => candidate.toLowerCase() === role) ?? null
}

const initialRole = computed(() =>
  requestedPlan.value ? UserRole.OWNER : explicitRoleFromQuery(route.query.role)
)

const form = ref({
  role: initialRole.value,
  firstName: '',
  lastName: '',
  email: '',
  password: '',
  confirmPassword: '',
  companyName: '',
  fleetSize: '',
  licenseNumber: '',
  licenseExpiry: '',
  workshopName: '',
  workshopCity: '',
  workshopSpecialty: '',
  acceptedTerms: false
})

const selectedPlan = ref(requestedPlan.value ?? null)
const plan = computed(() => (form.value.role === UserRole.OWNER ? selectedPlan.value : null))
const totalProfileSteps = computed(() => (form.value.role === UserRole.OWNER ? 2 : 1))

const fullName = computed(() =>
  [form.value.firstName.trim(), form.value.lastName.trim()].filter(Boolean).join(' ')
)

const emailInitials = computed(() => {
  const source = fullName.value || form.value.email.trim() || 'F'
  return source
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
})

watch(requestedPlan, (value) => {
  if (value) {
    selectedPlan.value = value
    form.value.role = UserRole.OWNER
  }
})

watch(
  () => form.value.role,
  (role) => {
    error.value = ''
    if (step.value === 'payment' && role !== UserRole.OWNER) {
      step.value = 'profile'
    }
    if (role !== UserRole.OWNER) {
      form.value.companyName = ''
      form.value.fleetSize = ''
    }
    if (role !== UserRole.DRIVER) {
      form.value.licenseNumber = ''
      form.value.licenseExpiry = ''
    }
    if (role !== UserRole.MECHANIC) {
      form.value.workshopName = ''
      form.value.workshopCity = ''
      form.value.workshopSpecialty = ''
    }
    if (role && role !== UserRole.OWNER && route.query.plan) {
      const query = { ...route.query, role: role.toLowerCase() }
      delete query.plan
      router.replace({ query })
    }
  }
)

function errorText(message) {
  return message.startsWith('auth.') ? t(message) : message
}

function planLimitText(item) {
  return item.vehicleLimit ? t('auth.plan.upTo', { count: item.vehicleLimit }) : t('auth.plan.unlimited')
}

function choosePlan(item) {
  form.value.role = UserRole.OWNER
  selectedPlan.value = item
  error.value = ''
  const query = { ...route.query, plan: item.id }
  delete query.role
  router.replace({ query })
}

function formatCardNumber() {
  card.value.number = card.value.number.replace(/\D/g, '').slice(0, 16).replace(/(.{4})/g, '$1 ').trim()
}

function formatExpiry() {
  const digits = card.value.expiry.replace(/\D/g, '').slice(0, 4)
  card.value.expiry = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits
}

function cardIsValid() {
  const digits = card.value.number.replace(/\D/g, '')
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(card.value.expiry)) return false
  const [mm, yy] = card.value.expiry.split('/').map(Number)
  const now = new Date()
  const notExpired =
    2000 + yy > now.getFullYear() || (2000 + yy === now.getFullYear() && mm >= now.getMonth() + 1)
  return card.value.holder.trim().length > 1 && digits.length >= 13 && notExpired && /^\d{3,4}$/.test(card.value.cvv)
}

function showLegalDocument(kind) {
  legalDocument.value = kind
  legalModalOpen.value = true
}

function continueFromCredentials() {
  error.value = ''
  if (form.value.password !== form.value.confirmPassword) {
    error.value = 'auth.errors.passwordMismatch'
    return
  }
  if (!form.value.acceptedTerms) {
    error.value = 'auth.errors.termsRequired'
    return
  }
  if (!card.value.holder && fullName.value) {
    card.value.holder = fullName.value
  }
  step.value = 'profile'
}

function validateProfileStep() {
  if (!form.value.role) {
    error.value = 'auth.errors.googleRoleRequired'
    return false
  }
  if (form.value.role === UserRole.OWNER && !plan.value) {
    error.value = 'auth.errors.ownerPlanRequired'
    return false
  }
  const roleFields = {
    [UserRole.OWNER]: [form.value.companyName, form.value.fleetSize],
    [UserRole.DRIVER]: [form.value.licenseNumber, form.value.licenseExpiry],
    [UserRole.MECHANIC]: [form.value.workshopName, form.value.workshopCity, form.value.workshopSpecialty]
  }[form.value.role]

  if (roleFields.some((value) => !String(value).trim())) {
    error.value = 'auth.errors.roleFieldsRequired'
    return false
  }
  if (form.value.role === UserRole.DRIVER && form.value.licenseExpiry < minLicenseExpiry) {
    error.value = 'auth.errors.licenseExpired'
    return false
  }
  if (plan.value?.vehicleLimit && Number(form.value.fleetSize) > plan.value.vehicleLimit) {
    error.value = t('auth.errors.fleetSizeExceedsPlan', { plan: plan.value.name, limit: plan.value.vehicleLimit })
    return false
  }
  return true
}

async function continueFromProfile() {
  error.value = ''
  if (!validateProfileStep()) return
  if (form.value.role === UserRole.OWNER && plan.value) {
    if (!card.value.holder && fullName.value) card.value.holder = fullName.value
    step.value = 'payment'
    return
  }
  await completeEmailRegistration()
}

async function submitPayment() {
  error.value = ''
  if (!plan.value) {
    error.value = 'auth.errors.ownerPlanRequired'
    step.value = 'profile'
    return
  }
  if (!cardIsValid()) {
    error.value = 'auth.errors.cardInvalid'
    return
  }
  await completeEmailRegistration(true)
}

async function completeEmailRegistration(withPayment = false) {
  try {
    paying.value = true
    if (withPayment) await new Promise((resolve) => setTimeout(resolve, 1500)) // simulated payment gateway
    await session.register({
      firstName: form.value.firstName.trim(),
      lastName: form.value.lastName.trim(),
      email: form.value.email.trim(),
      password: form.value.password,
      role: form.value.role,
      companyName: form.value.role === UserRole.OWNER ? form.value.companyName.trim() : '',
      fleetSize: form.value.role === UserRole.OWNER ? Number(form.value.fleetSize) : null,
      licenseNumber: form.value.role === UserRole.DRIVER ? form.value.licenseNumber.trim() : '',
      licenseExpiry: form.value.role === UserRole.DRIVER ? form.value.licenseExpiry : '',
      workshopName: form.value.role === UserRole.MECHANIC ? form.value.workshopName.trim() : '',
      workshopCity: form.value.role === UserRole.MECHANIC ? form.value.workshopCity.trim() : '',
      workshopSpecialty: form.value.role === UserRole.MECHANIC ? form.value.workshopSpecialty.trim() : '',
      plan: withPayment ? plan.value.id : null,
      cardLast4: withPayment ? card.value.number.replace(/\D/g, '').slice(-4) : null,
      cardExpiry: withPayment ? card.value.expiry : null
    })
    if (withPayment && !session.user?.subscription) {
      subscriptionService.activate(session.user?.id, plan.value.id, card.value)
    }
    router.replace('/dashboard')
  } catch (exception) {
    error.value = exception.message
  } finally {
    paying.value = false
  }
}

const restoredGooglePlan = computed(() => findPlan(googleRolePrompt.value?.planId) ?? requestedPlan.value)

async function signUpWithGoogle(idToken) {
  error.value = ''
  googleBusy.value = true
  try {
    const details = await session.inspectGoogleSignIn({
      ...(typeof idToken === 'string' ? { idToken } : {})
    })

    if (details.profile) {
      googleOnboardingStorage.clear()
      await session.loginWithGoogle({ idToken: details.idToken })
      router.replace('/dashboard')
      return
    }

    const pending = {
      idToken: details.idToken,
      email: details.email,
      firstName: details.firstName,
      lastName: details.lastName,
      picture: details.picture,
      exp: details.exp,
      role: initialRole.value,
      planId: requestedPlan.value?.id ?? null,
      step: 'role',
      origin: 'register',
      fromLogin: false
    }
    googleOnboardingStorage.save(pending)
    googleRolePrompt.value = pending
  } catch (exception) {
    error.value = exception.message
  } finally {
    googleBusy.value = false
  }
}

function updateGoogleState(patch) {
  googleOnboardingStorage.patch(patch)
}

function finishGoogleOnboarding() {
  googleOnboardingStorage.clear()
  googleRolePrompt.value = null
  router.replace('/dashboard')
}

function switchGoogleAccount() {
  const cameFromLogin = Boolean(googleRolePrompt.value?.fromLogin)
  googleOnboardingStorage.clear()
  googleRolePrompt.value = null
  error.value = ''
  step.value = 'credentials'
  if (cameFromLogin) router.replace('/login')
}

async function useEmailRegister() {
  googleOnboardingStorage.clear()
  googleRolePrompt.value = null
  error.value = ''
  step.value = 'credentials'
  await nextTick()
  document.getElementById('register-first-name')?.focus()
}
</script>

<template>
  <AuthShell active-tab="register">
    <section class="auth-view">
      <h2 class="auth-title">{{ t('auth.register.title') }}</h2>
      <p class="auth-subtitle">{{ t('auth.register.subtitle') }}</p>

      <GoogleOnboarding
        v-if="googleRolePrompt"
        mode="register"
        :prompt="googleRolePrompt"
        :show-new-account-notice="Boolean(googleRolePrompt.fromLogin)"
        :initial-role="googleRolePrompt.role ?? initialRole"
        :initial-plan="restoredGooglePlan"
        :initial-step="googleRolePrompt.step"
        @state-change="updateGoogleState"
        @switch-account="switchGoogleAccount"
        @use-email="useEmailRegister"
        @complete="finishGoogleOnboarding"
      />

      <!-- Step 1: Google sign-up OR compact email credentials (symmetric with /login) -->
      <template v-else-if="step === 'credentials'">
        <div v-if="requestedPlan" class="preselected-plan-pill" data-testid="selected-plan">
          <span class="pill-kicker">{{ t('auth.plan.selected') }}</span>
          <div class="pill-row">
            <strong>{{ requestedPlan.name }}</strong>
            <span>S/ {{ requestedPlan.priceMonthly }} {{ t('auth.plan.perMonth') }}</span>
          </div>
          <small>{{ planLimitText(requestedPlan) }}</small>
        </div>

        <GoogleSignInButton
          v-if="googleEnabled"
          mode="signup"
          class="google-button"
          @credential="signUpWithGoogle"
          @unavailable="googleEnabled = false"
        />
        <button
          v-else
          type="button"
          class="auth-button auth-button-outline google-button"
          :disabled="googleBusy"
          @click="signUpWithGoogle()"
        >
          <svg class="google-mark" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.91c-.58 2.96-2.26 5.48-4.76 7.18l7.73 6C44.39 38.06 46.98 31.9 46.98 24.55z"/><path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.19a23.9 23.9 0 0 0 0 21.56l7.98-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.8l-7.73-6c-2.14 1.44-4.88 2.3-8.17 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
          <span>{{ t('auth.register.google') }}</span>
        </button>

        <div class="auth-divider"><span>{{ t('auth.login.orEmail') }}</span></div>

        <form class="credentials-form" @submit.prevent="continueFromCredentials">
          <div class="name-grid">
            <div class="auth-field">
              <label for="register-first-name">{{ t('auth.register.firstName') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-user field-icon" aria-hidden="true" />
                <input id="register-first-name" v-model="form.firstName" :placeholder="t('auth.register.firstPlaceholder')" autocomplete="given-name" maxlength="50" required />
              </div>
            </div>
            <div class="auth-field">
              <label for="register-last-name">{{ t('auth.register.lastName') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-user field-icon" aria-hidden="true" />
                <input id="register-last-name" v-model="form.lastName" :placeholder="t('auth.register.lastPlaceholder')" autocomplete="family-name" maxlength="50" required />
              </div>
            </div>
          </div>

          <div class="auth-field">
            <label for="register-email">{{ t('auth.register.email') }} <span class="required">*</span></label>
            <div class="auth-input-wrap">
              <i class="pi pi-envelope field-icon" aria-hidden="true" />
              <input id="register-email" v-model="form.email" type="email" :placeholder="t('auth.register.emailPlaceholder')" autocomplete="email" autocapitalize="none" spellcheck="false" inputmode="email" maxlength="100" required />
            </div>
          </div>

          <div class="auth-field">
            <label for="register-password">{{ t('auth.register.password') }} <span class="required">*</span></label>
            <div class="auth-input-wrap">
              <i class="pi pi-lock field-icon" aria-hidden="true" />
              <input id="register-password" v-model="form.password" :type="showPassword ? 'text' : 'password'" :placeholder="t('auth.register.passwordPlaceholder')" autocomplete="new-password" minlength="8" required />
              <button type="button" class="password-toggle" :aria-label="showPassword ? t('auth.hidePassword') : t('auth.showPassword')" @click="showPassword = !showPassword">
                <i :class="showPassword ? 'pi pi-eye-slash' : 'pi pi-eye'" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div class="auth-field">
            <label for="register-confirm-password">{{ t('auth.register.confirmPassword') }} <span class="required">*</span></label>
            <div class="auth-input-wrap">
              <i class="pi pi-lock field-icon" aria-hidden="true" />
              <input id="register-confirm-password" v-model="form.confirmPassword" :type="showPassword ? 'text' : 'password'" :placeholder="t('auth.register.confirmPlaceholder')" autocomplete="new-password" required />
            </div>
          </div>

          <label class="terms-check">
            <input v-model="form.acceptedTerms" type="checkbox" />
            <span>
              {{ t('auth.register.agreePrefix') }}
              <button class="legal-link" type="button" @click="showLegalDocument('terms')">{{ t('auth.register.termsLink') }}</button>
              {{ t('auth.register.agreeJoin') }}
              <button class="legal-link" type="button" @click="showLegalDocument('privacy')">{{ t('auth.register.privacyLink') }}</button>
            </span>
          </label>

          <p v-if="error" class="auth-alert" role="alert">
            <i class="pi pi-exclamation-circle" aria-hidden="true" />
            <span>{{ errorText(error) }}</span>
          </p>

          <button class="auth-button auth-button-primary" type="submit">{{ t('auth.register.continue') }}</button>
        </form>

        <p class="auth-foot">
          {{ t('auth.register.haveAccount') }}
          <RouterLink class="auth-link" to="/login">{{ t('auth.register.login') }}</RouterLink>
        </p>
      </template>

      <!-- Step 2: Role, Plan & Role details (same card rhythm as GoogleOnboarding) -->
      <div v-else-if="step === 'profile'" class="wizard-wrap">
        <form class="wizard-card" @submit.prevent="continueFromProfile">
          <div class="identity-bar">
            <span class="identity-initials" aria-hidden="true">{{ emailInitials }}</span>
            <div class="identity-meta">
              <span class="identity-kicker">{{ t('auth.register.emailAccount') }}</span>
              <strong class="identity-name">{{ fullName }}</strong>
              <span class="identity-email">{{ form.email }}</span>
            </div>
            <button type="button" class="identity-edit" :disabled="paying" @click="step = 'credentials'; error = ''">
              {{ t('auth.register.edit') }}
            </button>
          </div>

          <div class="step-head">
            <h3 class="card-title">{{ t('auth.register.profileTitle') }}</h3>
            <span v-if="totalProfileSteps > 1" class="step-pill">{{ t('auth.google.stepOf', { current: 1, total: totalProfileSteps }) }}</span>
          </div>
          <p class="card-subtitle">{{ t('auth.register.profileSubtitle') }}</p>

          <div class="auth-field card-field">
            <span class="auth-label">{{ t('auth.register.roleLabel') }}</span>
            <div class="role-segment" role="radiogroup" :aria-label="t('auth.register.roleLabel')">
              <label v-for="candidate in roles" :key="candidate" :class="{ selected: form.role === candidate }">
                <input v-model="form.role" type="radio" :value="candidate" />
                <span>{{ t(`auth.register.${candidate.toLowerCase()}`) }}</span>
              </label>
            </div>
          </div>

          <div v-if="form.role === UserRole.OWNER" class="owner-plan-picker" data-testid="selected-plan">
            <p>{{ t('auth.register.ownerPlanPrompt') }}</p>
            <div class="plan-choice-grid" role="group" :aria-label="t('auth.register.ownerPlanPrompt')">
              <button
                v-for="item in plans"
                :key="item.id"
                type="button"
                :class="{ selected: plan?.id === item.id }"
                @click="choosePlan(item)"
              >
                <strong>{{ item.name }}</strong>
                <span>S/ {{ item.priceMonthly }} {{ t('auth.plan.perMonth') }}</span>
                <small>{{ planLimitText(item) }}</small>
              </button>
            </div>
          </div>

          <div v-if="form.role === UserRole.OWNER" class="role-fields">
            <div class="auth-field card-field">
              <label for="register-company">{{ t('auth.register.company') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-building field-icon" aria-hidden="true" />
                <input id="register-company" v-model="form.companyName" :placeholder="t('auth.register.companyPlaceholder')" maxlength="150" autocomplete="organization" required />
              </div>
            </div>
            <div class="auth-field card-field">
              <label for="register-fleet-size">{{ t('auth.register.fleetSize') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-truck field-icon" aria-hidden="true" />
                <input id="register-fleet-size" v-model="form.fleetSize" type="number" min="1" step="1" :placeholder="t('auth.register.fleetSizePlaceholder')" required />
              </div>
            </div>
          </div>

          <div v-else-if="form.role === UserRole.DRIVER" class="driver-fields">
            <div class="auth-field card-field">
              <label for="register-license-number">{{ t('auth.register.licenseNumber') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-id-card field-icon" aria-hidden="true" />
                <input id="register-license-number" v-model="form.licenseNumber" :placeholder="t('auth.register.licenseNumberPlaceholder')" maxlength="30" required />
              </div>
            </div>
            <div class="auth-field card-field">
              <label for="register-license-expiry">{{ t('auth.register.licenseExpiry') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-calendar field-icon" aria-hidden="true" />
                <input id="register-license-expiry" v-model="form.licenseExpiry" type="date" :min="minLicenseExpiry" required />
              </div>
              <small class="field-example">{{ t('auth.register.licenseExpiryExample') }}</small>
            </div>
          </div>

          <div v-else-if="form.role === UserRole.MECHANIC" class="role-fields">
            <div class="auth-field card-field">
              <label for="register-workshop">{{ t('auth.register.workshop') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-wrench field-icon" aria-hidden="true" />
                <input id="register-workshop" v-model="form.workshopName" :placeholder="t('auth.register.workshopPlaceholder')" maxlength="100" required />
              </div>
            </div>
            <div class="auth-field card-field">
              <label for="register-workshop-city">{{ t('auth.register.workshopCity') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-map-marker field-icon" aria-hidden="true" />
                <input id="register-workshop-city" v-model="form.workshopCity" :placeholder="t('auth.register.workshopCityPlaceholder')" maxlength="100" required />
              </div>
            </div>
            <div class="auth-field card-field">
              <label for="register-workshop-specialty">{{ t('auth.register.workshopSpecialty') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-wrench field-icon" aria-hidden="true" />
                <input id="register-workshop-specialty" v-model="form.workshopSpecialty" :placeholder="t('auth.register.workshopSpecialtyPlaceholder')" maxlength="100" required />
              </div>
            </div>
          </div>

          <button type="button" class="step-back-link" :disabled="paying" @click="step = 'credentials'; error = ''">
            <i class="pi pi-arrow-left" aria-hidden="true" />
            <span>{{ t('auth.register.backToCredentials') }}</span>
          </button>

          <p v-if="error" class="auth-alert" role="alert">
            <i class="pi pi-exclamation-circle" aria-hidden="true" />
            <span>{{ errorText(error) }}</span>
          </p>

          <button class="auth-button auth-button-primary" type="submit" :disabled="!form.role || paying || (form.role === UserRole.OWNER && !plan)">
            <template v-if="form.role === UserRole.OWNER && plan">{{ t('auth.register.continueToPayment') }}</template>
            <template v-else-if="paying">{{ t('auth.checkout.processing') }}</template>
            <template v-else>{{ t('auth.register.submit') }}</template>
          </button>
        </form>
      </div>

      <!-- Step 3: Payment (Owners only) -->
      <div v-else-if="step === 'payment' && plan" class="wizard-wrap">
        <form class="wizard-card checkout" aria-live="polite" @submit.prevent="submitPayment">
          <div class="identity-bar">
            <span class="identity-initials" aria-hidden="true">{{ emailInitials }}</span>
            <div class="identity-meta">
              <span class="identity-kicker">{{ t('auth.register.emailAccount') }}</span>
              <strong class="identity-name">{{ fullName }}</strong>
              <span class="identity-email">{{ form.email }}</span>
            </div>
            <button type="button" class="identity-edit" :disabled="paying" @click="step = 'credentials'; error = ''">
              {{ t('auth.register.edit') }}
            </button>
          </div>

          <div class="step-head">
            <h3 class="card-title">{{ t('auth.checkout.title') }}</h3>
            <span class="step-pill">{{ t('auth.google.stepOf', { current: 2, total: 2 }) }}</span>
          </div>
          <p class="card-subtitle">{{ t('auth.checkout.subtitle', { plan: plan.name }) }}</p>
          <p class="auth-local-note">{{ t('auth.checkout.simulated') }}</p>

          <div class="auth-field card-field">
            <label for="card-holder">{{ t('auth.checkout.cardHolder') }} <span class="required">*</span></label>
            <div class="auth-input-wrap">
              <i class="pi pi-user field-icon" aria-hidden="true" />
              <input id="card-holder" v-model="card.holder" autocomplete="cc-name" maxlength="60" required />
            </div>
          </div>
          <div class="auth-field card-field">
            <label for="card-number">{{ t('auth.checkout.cardNumber') }} <span class="required">*</span></label>
            <div class="auth-input-wrap">
              <i class="pi pi-credit-card field-icon" aria-hidden="true" />
              <input id="card-number" v-model="card.number" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242" maxlength="19" required @input="formatCardNumber" />
            </div>
          </div>
          <div class="name-grid">
            <div class="auth-field card-field">
              <label for="card-expiry">{{ t('auth.checkout.expiry') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-calendar field-icon" aria-hidden="true" />
                <input id="card-expiry" v-model="card.expiry" inputmode="numeric" autocomplete="cc-exp" placeholder="08/28" maxlength="5" required @input="formatExpiry" />
              </div>
            </div>
            <div class="auth-field card-field">
              <label for="card-cvv">{{ t('auth.checkout.cvv') }} <span class="required">*</span></label>
              <div class="auth-input-wrap">
                <i class="pi pi-lock field-icon" aria-hidden="true" />
                <input id="card-cvv" v-model="card.cvv" inputmode="numeric" autocomplete="cc-csc" placeholder="123" maxlength="4" required />
              </div>
            </div>
          </div>

          <div class="checkout-total">
            <span>{{ t('auth.checkout.total') }}</span>
            <strong>S/ {{ plan.priceMonthly }}</strong>
          </div>

          <button type="button" class="step-back-link" :disabled="paying" @click="step = 'profile'; error = ''">
            <i class="pi pi-arrow-left" aria-hidden="true" />
            <span>{{ t('auth.google.back') }}</span>
          </button>

          <p v-if="error" class="auth-alert" role="alert">
            <i class="pi pi-exclamation-circle" aria-hidden="true" />
            <span>{{ errorText(error) }}</span>
          </p>

          <button class="auth-button auth-button-primary" type="submit" :disabled="paying">
            <template v-if="paying">{{ t('auth.checkout.processing') }}</template>
            <template v-else>{{ t('auth.checkout.pay', { amount: plan.priceMonthly }) }}</template>
          </button>
        </form>
      </div>
    </section>
    <LegalDocumentModal v-model="legalModalOpen" :kind="legalDocument" />
  </AuthShell>
</template>

<style scoped>
.auth-view { min-width: 0; }
.auth-title { margin: 0; color: var(--auth-ink); font-family: var(--flotix-font-display, 'Barlow Semi Condensed', sans-serif); font-size: 1.9rem; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; }
.auth-subtitle { margin: .4rem 0 0; color: var(--auth-muted); }

.preselected-plan-pill { display: grid; gap: .15rem; margin-top: 1rem; padding: .75rem .9rem; border: 1px solid #bfdbfe; border-radius: 10px; background: #eff6ff; color: #0f172a; }
.pill-kicker { color: #0662bd; font-size: .7rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.pill-row { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; }
.pill-row strong { font-size: 1.05rem; }
.pill-row span { color: #0879e8; font-size: .9rem; font-weight: 700; }
.preselected-plan-pill small { color: #64748b; font-size: .78rem; }

.google-button { margin-top: 1.25rem; }
.google-mark { width: 1.15rem; height: 1.15rem; }
.auth-divider { display: flex; align-items: center; gap: .8rem; margin: 1rem 0 .25rem; color: #64748b; font-size: .8rem; }
.auth-divider::before, .auth-divider::after { height: 1px; flex: 1; background: var(--auth-line, #e2e8f0); content: ''; }

.credentials-form { display: grid; gap: .9rem; margin-top: 1rem; }

.wizard-wrap { display: grid; gap: .75rem; margin-top: 1.25rem; }
.wizard-card { display: grid; gap: .85rem; padding: 1rem; border: 1px solid #bfdbfe; border-radius: 10px; background: #f8fbff; color: #0f172a; }
.step-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.card-title { margin: 0; color: #0f172a; font-size: 1.1rem; }
.step-pill { padding: .2rem .55rem; border: 1px solid #bfdbfe; border-radius: 999px; background: #eff6ff; color: #0662bd; font-size: .72rem; font-weight: 700; white-space: nowrap; }
.card-subtitle { margin: -.45rem 0 0; color: #64748b; font-size: .85rem; }

.identity-bar { display: flex; align-items: center; gap: .65rem; padding: .6rem .75rem; border: 1px solid #dbeafe; border-radius: 8px; background: #fff; }
.identity-initials { display: grid; width: 2.25rem; height: 2.25rem; flex: 0 0 auto; place-items: center; border: 1px solid #bfdbfe; border-radius: 999px; background: #eef6ff; color: #0879e8; font-size: .82rem; font-weight: 700; }
.identity-meta { display: grid; min-width: 0; flex: 1; line-height: 1.22; }
.identity-kicker { color: #0879e8; font-size: .65rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.identity-name { color: #0f172a; font-size: .84rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.identity-email { color: #64748b; font-size: .76rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.identity-edit { flex: 0 0 auto; padding: .35rem .6rem; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; color: #334155; font: inherit; font-size: .74rem; font-weight: 600; cursor: pointer; }
.identity-edit:hover:not(:disabled) { border-color: #0879e8; background: #eff6ff; color: #0879e8; }
.identity-edit:disabled { opacity: .55; cursor: not-allowed; }

.auth-button { display: inline-flex; width: 100%; min-height: 46px; align-items: center; justify-content: center; gap: .55rem; border: 1.5px solid transparent; border-radius: 6px; font: inherit; font-size: .95rem; font-weight: 700; cursor: pointer; transition: background-color .15s ease, border-color .15s ease, color .15s ease, transform .12s cubic-bezier(.23,1,.32,1); }
.auth-button:active { transform: scale(.98); }
.auth-button:disabled { opacity: .6; cursor: not-allowed; transform: none; }
.auth-button-primary { background: #0879e8; color: #fff; }
.auth-button-primary:hover:not(:disabled) { background: #0662bd; }
.auth-button-outline { border-color: #cbd5e1; background: #fff; color: #0f172a; }
.auth-button-outline:hover:not(:disabled) { border-color: #0879e8; color: #0879e8; }

.role-fields { display: grid; gap: .8rem; }
.field-example { color: #64748b; font-size: .74rem; }
.auth-field { display: grid; min-width: 0; gap: .35rem; }
.auth-field label, .auth-label { font-size: .875rem; font-weight: 600; color: var(--auth-ink); }
.card-field label, .card-field .auth-label { color: #0f172a; }
.required { color: #a52a1c; }
.name-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; }
.driver-fields { display: grid; grid-template-columns: 1fr 1fr; align-items: start; gap: .75rem; }
.driver-fields .auth-field label { display: flex; min-height: 2.3rem; align-items: flex-end; }
.auth-input-wrap { position: relative; display: flex; min-width: 0; align-items: center; }
.auth-input-wrap input { width: 100%; min-height: 44px; padding: .6rem .85rem .6rem 2.4rem; border: 1px solid #cbd5e1; border-radius: 6px; outline: none; background: #fff; color: #0f172a; font: inherit; font-size: .92rem; transition: border-color .15s ease, box-shadow .15s ease; }
.auth-input-wrap input::placeholder { color: #94a3b8; }
.auth-input-wrap input:hover { border-color: #94a3b8; }
.auth-input-wrap input:focus { border-color: #0879e8; box-shadow: 0 0 0 3px rgba(8,121,232,.18); }
.field-icon { position: absolute; left: .8rem; color: #64748b; font-size: 1rem; pointer-events: none; }
.password-toggle { position: absolute; right: .35rem; display: grid; width: 2.1rem; height: 2.1rem; place-items: center; border: 0; border-radius: 6px; background: none; color: #64748b; font-size: 1rem; cursor: pointer; }
.password-toggle:hover { background: #eef6ff; color: #0f172a; }

.role-segment { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; padding: 3px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
.role-segment label { position: relative; display: flex; min-height: 40px; align-items: center; justify-content: center; padding: .55rem .25rem; border-radius: 6px; color: #64748b; font-size: .8rem; font-weight: 600; text-align: center; cursor: pointer; }
.role-segment label:hover { color: #0f172a; }
.role-segment label.selected { background: #eef6ff; color: #0879e8; }
.role-segment input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.role-segment input:focus-visible + span { outline: 2px solid #f2a93d; outline-offset: 2px; }

.owner-plan-picker { padding: .75rem; border: 1px solid #dbeafe; border-radius: 8px; background: #fff; }
.owner-plan-picker > p { margin: 0 0 .6rem; color: #334155; font-size: .84rem; }
.plan-choice-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.plan-choice-grid button { display: grid; gap: .2rem; min-width: 0; padding: .6rem .45rem; border: 1px solid #bfdbfe; border-radius: 7px; background: #fff; color: #0f172a; font: inherit; font-size: .8rem; text-align: left; cursor: pointer; }
.plan-choice-grid button:hover, .plan-choice-grid button:focus-visible { border-color: #0879e8; background: #eff6ff; }
.plan-choice-grid button.selected { border-color: #0879e8; background: #eef6ff; box-shadow: 0 0 0 2px rgba(8,121,232,.18); }
.plan-choice-grid button span { color: #334155; font-size: .73rem; font-weight: 600; }
.plan-choice-grid button small { color: #64748b; font-size: .7rem; }

.auth-local-note { margin: 0; padding: .6rem .75rem; border: 1px solid #bfdbfe; border-radius: 7px; background: #eff6ff; color: #1e3a8a; font-size: .8rem; line-height: 1.45; }
.checkout-total { display: flex; justify-content: space-between; padding-top: .65rem; border-top: 1px solid #dbeafe; color: #0f172a; font-size: .95rem; }
.step-back-link { display: inline-flex; align-items: center; gap: .35rem; justify-self: start; padding: 0; border: 0; background: none; color: #0879e8; font: inherit; font-size: .84rem; font-weight: 600; cursor: pointer; }
.step-back-link:hover:not(:disabled) { text-decoration: underline; color: #0662bd; }
.step-back-link:disabled { opacity: .6; cursor: not-allowed; }

.terms-check { display: flex; align-items: flex-start; gap: .5rem; color: var(--auth-muted); font-size: .8rem; cursor: pointer; }
.legal-link { padding: 0; border: 0; background: none; color: #0879e8; font: inherit; font-size: inherit; text-decoration: underline; cursor: pointer; }
.legal-link:hover { color: #0662bd; }
.terms-check input { display: grid; width: 1.1rem; height: 1.1rem; flex: 0 0 auto; margin: .1rem 0 0; appearance: none; place-items: center; border: 1.5px solid #cbd5e1; border-radius: 4px; background: #fff; cursor: pointer; }
.terms-check input:checked { border-color: #0879e8; background: #0879e8; }
.terms-check input:checked::after { width: .3rem; height: .6rem; transform: rotate(45deg) translate(-1px,-1px); border: solid #fff; border-width: 0 2px 2px 0; content: ''; }

.auth-alert { display: flex; align-items: flex-start; gap: .6rem; margin: 0; padding: .7rem .85rem; border-radius: 6px; background: #fde4e1; color: #a52a1c; font-size: .86rem; font-weight: 500; }
.auth-alert i { margin-top: .2rem; }
.auth-foot { margin: 1.25rem 0 0; color: var(--auth-muted); font-size: .9rem; text-align: center; }
.auth-link { color: #0879e8; font-size: inherit; font-weight: 600; text-decoration: none; }
.auth-link:hover { text-decoration: underline; }

@media (max-width: 520px) {
  .name-grid, .driver-fields, .plan-choice-grid { grid-template-columns: 1fr; }
  .driver-fields .auth-field label { min-height: 0; }
  .identity-bar { flex-wrap: wrap; }
}
</style>
