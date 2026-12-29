<script setup>
import { computed, ref } from 'vue'
import { postJson } from '../api.js'

// Reached only when the session still carries a HR-issued PIN. The server blocks
// every other API call until this succeeds; no old PIN is asked for because the
// employee may never have received one.
const pin = ref('')
const pinConfirm = ref('')
const pinVisible = ref(false)
const confirmVisible = ref(false)
const loading = ref(false)
const errorMessage = ref('')

const pinMatches = computed(() => pin.value.length === 6 && pin.value === pinConfirm.value)
const canSubmit = computed(
  () => pin.value.length === 6 && pinConfirm.value.length === 6 && pinMatches.value && !loading.value
)

function sanitize(event) {
  const cleaned = event.target.value.replace(/\D/g, '').slice(0, 6)
  event.target.value = cleaned
  errorMessage.value = ''
  return cleaned
}

function onPin(event) {
  pin.value = sanitize(event)
}

function onPinConfirm(event) {
  pinConfirm.value = sanitize(event)
}

async function submit() {
  if (!canSubmit.value) return
  loading.value = true
  errorMessage.value = ''
  try {
    const { status, data } = await postJson('/api/auth/change-pin', {
      pin: pin.value,
      pinConfirm: pinConfirm.value,
    })
    if (status === 200 && data.ok === true) {
      pin.value = ''
      pinConfirm.value = ''
      window.location.assign(typeof data.redirectTo === 'string' ? data.redirectTo : '/login')
      return
    }
    if (status === 401) {
      window.location.assign('/login')
      return
    }
    errorMessage.value =
      typeof data.message === 'string' ? data.message : 'เปลี่ยน PIN ไม่สำเร็จ กรุณาลองใหม่'
  } catch {
    errorMessage.value = 'เปลี่ยน PIN ไม่สำเร็จ กรุณาลองใหม่'
  } finally {
    pin.value = ''
    pinConfirm.value = ''
    loading.value = false
  }
}
</script>

<template>
    <main class="content paper-page">
      <section class="card">
        <h1 class="title">เปลี่ยน PIN ก่อนใช้งาน</h1>
        <p class="sub">
          PIN ปัจจุบันออกโดยฝ่าย HR และใช้ได้เพียงครั้งเดียว กรุณากำหนด PIN 6 หลักของคุณเอง
          แล้วระบบจะพาไปยังหน้าหลัก
        </p>

        <label class="label" for="new-pin">PIN ใหม่ (6 หลัก)</label>
        <div class="field">
          <input
            id="new-pin"
            :type="pinVisible ? 'text' : 'password'"
            class="input"
            inputmode="numeric"
            autocomplete="new-password"
            maxlength="6"
            :value="pin"
            @input="onPin"
          />
          <button type="button" class="toggle" @click="pinVisible = !pinVisible">
            {{ pinVisible ? 'ซ่อน' : 'แสดง' }}
          </button>
        </div>

        <label class="label" for="confirm-pin">ยืนยัน PIN ใหม่</label>
        <div class="field">
          <input
            id="confirm-pin"
            :type="confirmVisible ? 'text' : 'password'"
            class="input"
            inputmode="numeric"
            autocomplete="new-password"
            maxlength="6"
            :value="pinConfirm"
            @input="onPinConfirm"
          />
          <button type="button" class="toggle" @click="confirmVisible = !confirmVisible">
            {{ confirmVisible ? 'ซ่อน' : 'แสดง' }}
          </button>
        </div>

        <p v-if="pin.length === 6 && !pinMatches" class="hint-error">PIN ทั้งสองช่องไม่ตรงกัน</p>
        <p v-else class="pin-hint">ห้ามใช้เลขซ้ำกันทั้ง 6 หลัก หรือชุดตัวเลขเรียงกัน</p>

        <p v-if="errorMessage" class="alert">{{ errorMessage }}</p>

        <v-btn color="primary" class="submit" :disabled="!canSubmit" :loading="loading" @click="submit">
          บันทึก PIN ใหม่
        </v-btn>
      </section>
    </main>
</template>

<style scoped>

.content {
  width: 100%;
  max-width: 440px;
  margin: 0 auto;
  padding: 24px 16px;
}

.card {
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: 24px;
}

.title {
  font-family: var(--font-title);
  margin: 0 0 8px;
  font-size: 24px;
  line-height: 1.3;
  font-weight: 600;
  color: var(--ink);
}

.sub {
  margin: 0 0 18px;
  font-size: 13px;
  color: var(--ink-muted);
}

.label {
  display: block;
  margin: 14px 0 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.field {
  display: flex;
  gap: 8px;
  align-items: center;
}

.input {
  flex: 1;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--paper-raised);
  color: var(--ink);
  font-family: inherit;
  font-size: 18px;
  letter-spacing: 0.24em;
}

.toggle {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  min-width: 44px;
  border: none;
  background: none;
  padding: 0 4px;
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

/* Not .hint: the shell paints that class as its own glass strip. */
.pin-hint {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--ink-muted);
}

.hint-error {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--danger);
}

.alert {
  margin: 14px 0 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fdecec;
  color: var(--danger);
  font-size: 13px;
}

.card .submit {
  min-height: 48px;
  margin-top: 18px;
  border-radius: 999px;
}
</style>
