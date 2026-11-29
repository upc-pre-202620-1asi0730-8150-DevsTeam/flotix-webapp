<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '../stores/session.store.js'
import { UserRole } from '../../domain/model/value-objects/user-role.js'
import { PLAN_CATALOG } from '../../domain/model/value-objects/subscription-plan.js'
import { subscriptionService } from '../../application/subscription.service.js'
import { disableGoogleAutoSelect } from '../../infrastructure/google-auth.service.js'

const props = defineProps({
  prompt: { type: Object, required: true },
  mode: { type: String, default: 'login' }, // 'login' | 'register'
  showNewAccountNotice: { type: Boolean, default: false },
  initialRole: { type: String, default: null },
  initialPlan: { type: Object, default: null },
  initialStep: { type: String, default: 'role' }
})

const emit = defineEmits(['switch-account', 'use-email', 'complete', 'state-change'])

const { t } = useI18n()
const session = useSessionStore()

const roles = Object.values(UserRole)
const plans = Object.values(PLAN_CATALOG)

const role = ref(props.initialPlan ? UserRole.OWNER : props.initialRole)
const plan = ref(props.initialPlan ?? null)
const step = ref(
  props.initialStep === 'payment' && role.value === UserRole.OWNER && plan.value ? 'payment' : 'role'
)
const busy = ref(false)
const error = ref('')
const avatarFailed = ref(false)

const fullName = computed(() =>
  [props.prompt?.firstName, props.prompt?.lastName].filter(Boolean).join(' ').trim()
)

const initials = computed(() => {
  const source = fullName.value || props.prompt?.email || 'G'
  return source
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
})

const card = ref({
  holder: fullName.value,
  number: '',
  expiry: '',
  cvv: ''
})

const needsPayment = computed(() => role.value === UserRole.OWNER)
const totalSteps = computed(() => (needsPayment.value ? 2 : 1))
const currentStepNumber = computed(() => (step.value === 'payment' ? 2 : 1))
const useEmailLabel = computed(() =>
  props.mode === 'register' ? t('auth.google.useEmailRegister') : t('auth.google.useEmailLogin')
)

function emitState() {
  emit('state-change', {
    role: role.value,
    planId: plan.value?.id ?? null,
    step: step.value
  })
}

watch(role, (value) => {
  error.value = ''
  if (value !== UserRole.OWNER) {
    plan.value = null
    step.value = 'role'
  }
  emitState()
})

watch(plan, () => emitState())
watch(step, () => emitState())

watch(
  () => props.prompt?.email,
  () => {
    avatarFailed.value = false
    if (!card.value.holder) card.value.holder = fullName.value
  }
)

function errorText(message) {
  return message.startsWith('auth.') ? t(message) : message
}

function planLimitText(item) {
  return item.vehicleLimit ? t('auth.plan.upTo', { count: item.vehicleLimit }) : t('auth.plan.unlimited')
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

function isTokenExpired() {
  if (!props.prompt?.exp) return false
  return Date.now() / 1000 >= Number(props.prompt.exp) - 30
}

async function continueFromRole() {
  error.value = ''
  if (!role.value) {
    error.value = 'auth.errors.googleRoleRequired'
    return
  }
  if (role.value === UserRole.OWNER) {
    if (!plan.value) {
      error.value = 'auth.errors.ownerPlanRequired'
      return
    }
    step.value = 'payment'
    return
  }

  await finishRegistration()
}

async function submitPayment() {
  error.value = ''
  if (!plan.value) {
    error.value = 'auth.errors.ownerPlanRequired'
    step.value = 'role'
    return
  }
  if (!cardIsValid()) {
    error.value = 'auth.errors.cardInvalid'
    return
  }

  await finishRegistration(true)
}

async function finishRegistration(withPayment = false) {
  if (isTokenExpired()) {
    error.value = 'auth.google.sessionExpired'
    return
  }

  busy.value = true
  try {
    if (withPayment) {
      await new Promise((resolve) => setTimeout(resolve, 1500)) // simulated payment gateway
    }
    const cardLast4 = withPayment ? card.value.number.replace(/\D/g, '').slice(-4) : null
    const cardExpiry = withPayment ? card.value.expiry : null

    await session.loginWithGoogle({
      idToken: props.prompt.idToken,
      role: role.value,
      plan: withPayment ? plan.value.id : null,
      cardLast4,
      cardExpiry
    })

    if (withPayment && !session.user?.subscription) {
      subscriptionService.activate(session.user?.id, plan.value.id, card.value)
    }

    emit('complete')
  } catch (exception) {
    error.value = exception.message
  } finally {
    busy.value = false
  }
}

function handleSwitchAccount() {
  disableGoogleAutoSelect()
  emit('switch-account')
}

function goBackToRole() {
  step.value = 'role'
  error.value = ''
}
</script>

<template>
  <div class="google-onboarding-wrap">
    <p v-if="showNewAccountNotice && step === 'role'" class="new-account-notice" role="status">
      <i class="pi pi-info-circle" aria-hidden="true" />
      <span>{{ t('auth.google.newAccountNotice') }}</span>
    </p>
    <section class="google-onboarding" role="group" :aria-label="t('auth.google.lastStep')">
      <div class="identity-bar">
        <div class="identity-avatar-wrap">
          <img
            v-if="prompt.picture && !avatarFailed"
            class="identity-avatar"
            :src="prompt.picture"
            :alt="fullName || prompt.email"
            referrerpolicy="no-referrer"
            @error="avatarFailed = true"
          />
          <span v-else class="identity-initials" aria-hidden="true">{{ initials }}</span>
          <span class="google-badge" aria-hidden="true">
            <svg viewBox="0 0 48 48" width="11" height="11"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.91c-.58 2.96-2.26 5.48-4.76 7.18l7.73 6C44.39 38.06 46.98 31.9 46.98 24.55z"/><path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.19a23.9 23.9 0 0 0 0 21.56l7.98-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.8l-7.73-6c-2.14 1.44-4.88 2.3-8.17 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
          </span>
        </div>
        <div class="identity-meta">
          <span class="identity-kicker">{{ t('auth.google.connectedWith') }}</span>
          <strong v-if="fullName" class="identity-name">{{ fullName }}</strong>
          <span class="identity-email">{{ prompt.email }}</span>
        </div>
        <button type="button" class="identity-switch" :disabled="busy" @click="handleSwitchAccount">
          {{ t('auth.google.switchAccount') }}
        </button>
      </div>

      <template v-if="step === 'role'">
        <div class="step-head">
          <h3 class="google-title">{{ t('auth.google.lastStep') }}</h3>
          <span v-if="totalSteps > 1" class="step-pill">{{ t('auth.google.stepOf', { current: currentStepNumber, total: totalSteps }) }}</span>
        </div>
        <p class="google-subtitle">{{ t('auth.google.lastStepSubtitle') }}</p>

        <span class="auth-label">{{ t('auth.register.roleLabel') }}</span>
        <div class="role-segment" role="radiogroup" :aria-label="t('auth.register.roleLabel')">
          <label v-for="candidate in roles" :key="candidate" :class="{ selected: role === candidate }">
            <input v-model="role" type="radio" :value="candidate" />
            <span>{{ t(`auth.register.${candidate.toLowerCase()}`) }}</span>
          </label>
        </div>

        <div v-if="role === UserRole.OWNER" class="google-plan-picker">
          <p>{{ t('auth.register.ownerPlanPrompt') }}</p>
          <div class="plan-choice-grid" role="group" :aria-label="t('auth.register.ownerPlanPrompt')">
            <button
              v-for="item in plans"
              :key="item.id"
              type="button"
              :class="{ selected: plan?.id === item.id }"
              @click="plan = item; error = ''"
            >
              <strong>{{ item.name }}</strong>
              <span>S/ {{ item.priceMonthly }} {{ t('auth.plan.perMonth') }}</span>
              <small>{{ planLimitText(item) }}</small>
            </button>
          </div>
        </div>

        <p v-if="error" class="auth-alert" role="alert">
          <i class="pi pi-exclamation-circle" aria-hidden="true" />
          <span>{{ errorText(error) }}</span>
        </p>

        <button
          type="button"
          class="auth-button auth-button-primary"
          :disabled="!role || busy || (needsPayment && !plan)"
          @click="continueFromRole"
        >
          <template v-if="needsPayment && plan">{{ t('auth.register.continueToPayment') }}</template>
          <template v-else>{{ t('auth.google.finish') }}</template>
        </button>
      </template>

      <form v-else class="checkout" aria-live="polite" @submit.prevent="submitPayment">
        <div class="step-head">
          <h3 class="google-title">{{ t('auth.checkout.title') }}</h3>
          <span class="step-pill">{{ t('auth.google.stepOf', { current: 2, total: 2 }) }}</span>
        </div>
        <p class="google-subtitle">{{ t('auth.checkout.subtitle', { plan: plan.name }) }}</p>
        <p class="auth-local-note">{{ t('auth.checkout.simulated') }}</p>

        <div class="auth-field">
          <label for="google-card-holder">{{ t('auth.checkout.cardHolder') }} <span class="required">*</span></label>
          <div class="auth-input-wrap">
            <i class="pi pi-user field-icon" aria-hidden="true" />
            <input id="google-card-holder" v-model="card.holder" autocomplete="cc-name" maxlength="60" required />
          </div>
        </div>

        <div class="auth-field">
          <label for="google-card-number">{{ t('auth.checkout.cardNumber') }} <span class="required">*</span></label>
          <div class="auth-input-wrap">
            <i class="pi pi-credit-card field-icon" aria-hidden="true" />
            <input
              id="google-card-number"
              v-model="card.number"
              inputmode="numeric"
              autocomplete="cc-number"
              placeholder="4242 4242 4242 4242"
              maxlength="19"
              required
              @input="formatCardNumber"
            />
          </div>
        </div>

        <div class="card-grid">
          <div class="auth-field">
            <label for="google-card-expiry">{{ t('auth.checkout.expiry') }} <span class="required">*</span></label>
            <div class="auth-input-wrap">
              <i class="pi pi-calendar field-icon" aria-hidden="true" />
              <input
                id="google-card-expiry"
                v-model="card.expiry"
                inputmode="numeric"
                autocomplete="cc-exp"
                placeholder="08/28"
                maxlength="5"
                required
                @input="formatExpiry"
              />
            </div>
          </div>
          <div class="auth-field">
            <label for="google-card-cvv">{{ t('auth.checkout.cvv') }} <span class="required">*</span></label>
            <div class="auth-input-wrap">
              <i class="pi pi-lock field-icon" aria-hidden="true" />
              <input
                id="google-card-cvv"
                v-model="card.cvv"
                inputmode="numeric"
                autocomplete="cc-csc"
                placeholder="123"
                maxlength="4"
                required
              />
            </div>
          </div>
        </div>

        <div class="checkout-total">
          <span>{{ t('auth.checkout.total') }}</span>
          <strong>S/ {{ plan.priceMonthly }}</strong>
        </div>

        <button type="button" class="checkout-back" :disabled="busy" @click="goBackToRole">
          <i class="pi pi-arrow-left" aria-hidden="true" />
          <span>{{ t('auth.google.back') }}</span>
        </button>

        <p v-if="error" class="auth-alert" role="alert">
          <i class="pi pi-exclamation-circle" aria-hidden="true" />
          <span>{{ errorText(error) }}</span>
        </p>

        <button class="auth-button auth-button-primary" type="submit" :disabled="busy">
          <template v-if="busy">{{ t('auth.checkout.processing') }}</template>
          <template v-else>{{ t('auth.checkout.pay', { amount: plan.priceMonthly }) }}</template>
        </button>
      </form>
    </section>

    <button type="button" class="use-email-button" :disabled="busy" @click="emit('use-email')">
      <i class="pi pi-envelope" aria-hidden="true" />
      <span>{{ useEmailLabel }}</span>
    </button>
  </div>
</template>

<style scoped>
.google-onboarding-wrap { display: grid; gap: .75rem; margin-top: 1.25rem; }
.new-account-notice { display: flex; align-items: flex-start; gap: .55rem; margin: 0; padding: .65rem .8rem; border: 1px solid #bfdbfe; border-radius: 8px; background: #eff6ff; color: #1e3a8a; font-size: .82rem; line-height: 1.4; }
.new-account-notice i { margin-top: .15rem; color: #0879e8; flex: 0 0 auto; }
.google-onboarding { display: grid; gap: .8rem; padding: 1rem; border: 1px solid #bfdbfe; border-radius: 10px; background: #f8fbff; color: #0f172a; }
.identity-bar { display: flex; align-items: center; gap: .65rem; padding: .6rem .75rem; border: 1px solid #dbeafe; border-radius: 8px; background: #fff; }
.identity-avatar-wrap { position: relative; flex: 0 0 auto; width: 2.25rem; height: 2.25rem; }
.identity-avatar, .identity-initials { width: 2.25rem; height: 2.25rem; border-radius: 999px; object-fit: cover; }
.identity-initials { display: grid; place-items: center; border: 1px solid #bfdbfe; background: #eef6ff; color: #0879e8; font-size: .82rem; font-weight: 700; }
.google-badge { position: absolute; right: -2px; bottom: -2px; display: grid; width: 1.05rem; height: 1.05rem; place-items: center; border: 1px solid #e2e8f0; border-radius: 999px; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.1); }
.identity-meta { display: grid; min-width: 0; flex: 1; line-height: 1.22; }
.identity-kicker { color: #0879e8; font-size: .65rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.identity-name { color: #0f172a; font-size: .84rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.identity-email { color: #64748b; font-size: .76rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.identity-switch { flex: 0 0 auto; padding: .35rem .6rem; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; color: #334155; font: inherit; font-size: .74rem; font-weight: 600; cursor: pointer; transition: border-color .15s ease, color .15s ease, background-color .15s ease; }
.identity-switch:hover:not(:disabled) { border-color: #0879e8; background: #eff6ff; color: #0879e8; }
.identity-switch:disabled { opacity: .55; cursor: not-allowed; }

.step-head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.google-title { margin: 0; color: #0f172a; font-size: 1.1rem; }
.step-pill { padding: .2rem .55rem; border: 1px solid #bfdbfe; border-radius: 999px; background: #eff6ff; color: #0662bd; font-size: .72rem; font-weight: 700; white-space: nowrap; }
.google-subtitle { margin: -.4rem 0 0; color: #64748b; font-size: .85rem; }
.auth-label { font-size: .875rem; font-weight: 600; color: #0f172a; }
.role-segment { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; padding: 3px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
.role-segment label { position: relative; display: flex; min-height: 40px; align-items: center; justify-content: center; padding: .55rem .25rem; border-radius: 6px; color: #64748b; font-size: .8rem; font-weight: 600; text-align: center; cursor: pointer; }
.role-segment label:hover { color: #0f172a; }
.role-segment label.selected { background: #eef6ff; color: #0879e8; }
.role-segment input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.role-segment input:focus-visible + span { outline: 2px solid #f2a93d; outline-offset: 2px; }
.google-plan-picker { padding: .75rem; border: 1px solid #dbeafe; border-radius: 8px; background: #fff; }
.google-plan-picker > p { margin: 0 0 .6rem; color: #334155; font-size: .85rem; }
.plan-choice-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; }
.plan-choice-grid button { display: grid; gap: .2rem; min-width: 0; padding: .6rem .45rem; border: 1px solid #bfdbfe; border-radius: 7px; background: #fff; color: #0f172a; font: inherit; font-size: .8rem; text-align: left; cursor: pointer; }
.plan-choice-grid button:hover, .plan-choice-grid button:focus-visible { border-color: #0879e8; background: #eff6ff; }
.plan-choice-grid button.selected { border-color: #0879e8; background: #eef6ff; box-shadow: 0 0 0 2px rgba(8,121,232,.18); }
.plan-choice-grid button span { color: #334155; font-size: .73rem; font-weight: 600; }
.plan-choice-grid button small { color: #64748b; font-size: .7rem; }

.auth-button { display: inline-flex; width: 100%; min-height: 46px; align-items: center; justify-content: center; gap: .5rem; border: 1.5px solid transparent; border-radius: 6px; font: inherit; font-size: .95rem; font-weight: 700; cursor: pointer; transition: background-color .15s ease, border-color .15s ease, color .15s ease, transform .12s cubic-bezier(.23,1,.32,1); }
.auth-button:active { transform: scale(.98); }
.auth-button:disabled { opacity: .6; cursor: not-allowed; transform: none; }
.auth-button-primary { background: #0879e8; color: #fff; }
.auth-button-primary:hover:not(:disabled) { background: #0662bd; }
.auth-alert { display: flex; align-items: flex-start; gap: .6rem; margin: 0; padding: .7rem .85rem; border-radius: 6px; background: #fde4e1; color: #a52a1c; font-size: .875rem; font-weight: 500; }
.auth-alert i { margin-top: .2rem; }
.checkout { display: grid; gap: .8rem; }
.auth-local-note { margin: 0; padding: .6rem .75rem; border: 1px solid #bfdbfe; border-radius: 7px; background: #eff6ff; color: #1e3a8a; font-size: .8rem; line-height: 1.45; }
.auth-field { display: grid; min-width: 0; gap: .35rem; }
.auth-field label { font-size: .875rem; font-weight: 600; color: #0f172a; }
.required { color: #a52a1c; }
.card-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; }
.auth-input-wrap { position: relative; display: flex; min-width: 0; align-items: center; }
.auth-input-wrap input { width: 100%; min-height: 44px; padding: .6rem .85rem .6rem 2.4rem; border: 1px solid #cbd5e1; border-radius: 6px; outline: none; background: #fff; color: #0f172a; font: inherit; font-size: .92rem; transition: border-color .15s ease, box-shadow .15s ease; }
.auth-input-wrap input::placeholder { color: #94a3b8; }
.auth-input-wrap input:hover { border-color: #94a3b8; }
.auth-input-wrap input:focus { border-color: #0879e8; box-shadow: 0 0 0 3px rgba(8,121,232,.18); }
.field-icon { position: absolute; left: .8rem; color: #64748b; font-size: 1rem; pointer-events: none; }
.checkout-total { display: flex; justify-content: space-between; padding-top: .65rem; border-top: 1px solid #dbeafe; color: #0f172a; font-size: .95rem; }
.checkout-back { display: inline-flex; align-items: center; gap: .35rem; justify-self: start; padding: 0; border: 0; background: none; color: #0879e8; font: inherit; font-size: .85rem; font-weight: 600; cursor: pointer; }
.checkout-back:hover:not(:disabled) { text-decoration: underline; color: #0662bd; }
.checkout-back:disabled { opacity: .6; cursor: not-allowed; }

.use-email-button { display: inline-flex; width: 100%; min-height: 42px; align-items: center; justify-content: center; gap: .5rem; padding: .5rem .85rem; border: 1px dashed #cbd5e1; border-radius: 8px; background: #fff; color: #475569; font: inherit; font-size: .85rem; font-weight: 600; cursor: pointer; transition: border-color .15s ease, color .15s ease, background-color .15s ease; }
.use-email-button:hover:not(:disabled) { border-color: #0879e8; border-style: solid; background: #f8fbff; color: #0879e8; }
.use-email-button:disabled { opacity: .55; cursor: not-allowed; }

@media (max-width: 520px) {
  .plan-choice-grid, .card-grid { grid-template-columns: 1fr; }
  .identity-bar { flex-wrap: wrap; }
}
</style>
