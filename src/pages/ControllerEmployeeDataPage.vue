<script setup>
import EmployeeDirectoryManager from '../components/EmployeeDirectoryManager.vue'
</script>

<template>
  <main class="page-main paper-page">
    <div class="page-head">
      <div>
        <h1 class="form-title">จัดการข้อมูลพนักงาน</h1>
        <p class="sub">
          เปลี่ยนแผนกและตำแหน่งของพนักงานรายคน และเปลี่ยนชื่อรายการแผนก/ตำแหน่งที่ใช้ร่วมกัน
        </p>
        <p class="form-hint">แสดงเฉพาะข้อมูลที่จำเป็น</p>
      </div>
      <RouterLink to="/meeting/controller" class="back">← กลับหน้าหลัก</RouterLink>
    </div>

    <EmployeeDirectoryManager base="/api/meeting/directory" />
  </main>
</template>

<style scoped>
.page-main {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding: 12px 0 64px;
}

.page-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  align-items: flex-start;
  justify-content: space-between;
}

.sub {
  max-width: 62ch;
  margin: 8px 0 0;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
}

.back {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ink);
  font: 600 15px/1.4 'Prompt', sans-serif;
  text-underline-offset: 4px;
}
</style>
