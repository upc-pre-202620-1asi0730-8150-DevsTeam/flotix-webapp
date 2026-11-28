<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { GOOGLE_AUTH_ENABLED, renderGoogleButton } from '../../infrastructure/google-auth.service.js'

const props = defineProps({ mode: { type: String, default: 'signin' } })
const emit = defineEmits(['credential', 'unavailable'])
const container = ref(null)
let disposed = false

onMounted(async () => {
  if (!GOOGLE_AUTH_ENABLED) {
    emit('unavailable')
    return
  }
  try {
    await renderGoogleButton(container.value, {
      text: props.mode === 'signup' ? 'signup_with' : 'signin_with',
      onCredential: (idToken) => {
        if (!disposed) emit('credential', idToken)
      }
    })
  } catch {
    if (!disposed) emit('unavailable')
  }
})

onBeforeUnmount(() => {
  disposed = true
})
</script>

<template>
  <div ref="container" class="google-sign-in-button" />
</template>

<style scoped>
.google-sign-in-button { width: 100%; min-height: 48px; }
.google-sign-in-button :deep(div[role='button']) { max-width: 100%; }
</style>
