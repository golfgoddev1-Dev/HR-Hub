<script setup>
import EmployeeDirectoryManager from '../components/EmployeeDirectoryManager.vue'
</script>

<template>

    <main class="content paper-page">
      <div class="head">
        <span class="head-mark material-symbols-outlined" aria-hidden="true">manage_accounts</span>
        <div class="head-copy">
          <h1 class="form-title">จัดการข้อมูลพนักงาน</h1>
          <p class="sub">
            ค้นหาพนักงานแล้วกดแก้ไข เพื่อแก้ข้อมูลส่วนตัว ดูเลขบัตรประชาชนเต็ม
            และกำหนดโควตาวันลารายปี หรือส่งออกรายชื่อเป็นไฟล์ Excel
          </p>
          <p class="audit">
            <span class="material-symbols-outlined" aria-hidden="true">history</span>
            <span>การแก้ไขและการดูเลขบัตรเต็มทุกครั้งจะถูกบันทึกไว้ในประวัติระบบ</span>
          </p>
        </div>
        <RouterLink to="/hr/employees/import" class="form-btn link">
          <span class="material-symbols-outlined" aria-hidden="true">upload_file</span>
          นำเข้าข้อมูลพนักงาน
        </RouterLink>
      </div>

      <EmployeeDirectoryManager base="/api/hr/directory" full />
    </main>
</template>

<style scoped>
.content {
  max-width: 1120px;
  margin: 0 auto;
  padding: 28px 0 64px;
}

.head {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 16px;
}

.head-mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: var(--ink);
  color: var(--on-ink);
  font-size: 28px;
}

.head-copy {
  flex: 1 1 320px;
  min-width: 0;
}

.sub {
  max-width: 62ch;
  margin: 8px 0 12px;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

.audit {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
}

.audit .material-symbols-outlined {
  flex: none;
  font-size: 20px;
}

.link {
  min-height: 48px;
}

.link .material-symbols-outlined {
  font-size: 20px;
}

@media (max-width: 640px) {
  .head-copy {
    flex-basis: 200px;
  }

  .link {
    width: 100%;
  }
}
</style>
