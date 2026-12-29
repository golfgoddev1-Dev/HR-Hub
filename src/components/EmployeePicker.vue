<script setup>
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

// Shared employee search for the HR leave forms. It reads the existing
// /api/hr/directory/employees search route, which already re-checks the hr role
// and hr_admins membership on every call.
const props = defineProps({
  modelValue: { type: Object, default: null },
  label: { type: String, default: 'พนักงาน' },
  placeholder: { type: String, default: 'พิมพ์ชื่อหรือรหัสพนักงาน' },
  // When set, the search is narrowed to that department before the limit, so
  // a small department still finds its own people.
  departmentId: { type: String, default: '' },
  // Approver and shift-lead pickers: a resigned (inactive) employee cannot
  // sign in, so they are never offered there.
  activeOnly: { type: Boolean, default: false },
})

const emit = defineEmits(['update:modelValue'])

const inputId = useId()
const input = ref(null)
const changeButton = ref(null)
const query = ref('')
const results = ref([])
const loading = ref(false)
const message = ref('')

let timer = null

async function search() {
  const text = query.value.replace(/\s+/g, ' ').trim()
  message.value = ''

  if (text.length < 2) {
    results.value = []
    if (text.length > 0) message.value = 'พิมพ์อย่างน้อย 2 ตัวอักษร'
    return
  }

  loading.value = true
  try {
    const params = new URLSearchParams({ q: text })
    if (props.departmentId) params.set('departmentId', props.departmentId)
    const response = await fetch(`/api/hr/directory/employees?${params.toString()}`, {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      results.value = []
      message.value = typeof data.message === 'string' ? data.message : 'ค้นหาไม่สำเร็จ'
      return
    }
    const list = Array.isArray(data.results) ? data.results : []
    // The server already filters; this keeps an older deployment honest.
    results.value = list.filter(
      (item) =>
        (!props.departmentId || item.departmentId === props.departmentId) &&
        (!props.activeOnly || item.isActive !== false),
    )
  } catch {
    results.value = []
    message.value = 'ค้นหาไม่สำเร็จ'
  } finally {
    loading.value = false
  }
}

watch(query, () => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(search, 300)
})

// Picking and clearing swap the field for the chosen name and back, so focus is
// handed to whichever control took its place.
async function select(item) {
  emit('update:modelValue', item)
  query.value = ''
  results.value = []
  await nextTick()
  changeButton.value?.focus()
}

async function clear() {
  emit('update:modelValue', null)
  await nextTick()
  input.value?.focus()
}

function display(item) {
  const name = item?.fullName || '—'
  const prefix = item?.namePrefix
  const withPrefix = prefix && !name.startsWith(prefix) ? `${prefix} ${name}` : name
  return item?.employeeCode ? `${withPrefix} (${item.employeeCode})` : withPrefix
}

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <div class="picker">
    <label class="form-label" :for="modelValue ? undefined : inputId">{{ label }}</label>

    <div v-if="props.modelValue" class="selected">
      <span class="selected-name">{{ display(props.modelValue) }}</span>
      <button
        ref="changeButton"
        type="button"
        class="clear"
        :aria-label="`เปลี่ยน${label}`"
        @click="clear"
      >
        เปลี่ยน
      </button>
    </div>

    <template v-else>
      <input
        :id="inputId"
        ref="input"
        v-model="query"
        class="form-control input"
        type="search"
        :placeholder="placeholder"
        autocomplete="off"
      />
      <p v-if="message" class="form-hint" role="status">{{ message }}</p>
      <p v-else-if="loading" class="form-hint" role="status">กำลังค้นหา…</p>
      <ul v-if="results.length" class="results">
        <li v-for="item in results" :key="item.id">
          <button type="button" class="result" @click="select(item)">
            <span class="result-name">{{ display(item) }}</span>
            <span class="result-meta">{{ item.departmentName || 'ไม่ระบุแผนก' }}</span>
          </button>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.picker {
  margin-bottom: 20px;
}

.selected {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  padding: 2px 2px 2px 14px;
  border: 1px solid var(--ink);
  border-radius: 12px;
  background: var(--paper-raised);
}

.selected-name {
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.clear {
  flex: none;
  min-width: 44px;
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--ink);
  font: 600 14px/1.3 'Prompt', sans-serif;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.results {
  margin: 8px 0 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--paper-raised);
  list-style: none;
}

.results li + li {
  border-top: 1px solid var(--line);
}

.result {
  display: grid;
  gap: 2px;
  width: 100%;
  min-height: 44px;
  padding: 10px 14px;
  border: 0;
  background: none;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

/* The list clips its corners, so the ring is drawn inside the row. */
.result:focus-visible {
  outline-offset: -2px;
}

.result-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.result-meta {
  font-size: 14px;
  color: var(--ink-muted);
}

@media (hover: hover) and (pointer: fine) {
  .result:hover {
    background: var(--scene);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .result {
    transition: background-color var(--motion-release) ease;
  }

  .results {
    animation: results-in var(--motion-hover) var(--motion-ease);
  }

  @keyframes results-in {
    from {
      opacity: 0;
      transform: translate3d(0, -8px, 0);
    }
  }
}
</style>
