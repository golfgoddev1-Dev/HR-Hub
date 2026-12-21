<script setup>
import EmployeeDirectoryManager from '../components/EmployeeDirectoryManager.vue'
</script>

<template>

    <main class="content">
      <div class="head">
        <span class="head-mark material-symbols-outlined" aria-hidden="true">manage_accounts</span>
        <div class="head-copy">
          <h1 class="title">จัดการข้อมูลพนักงาน</h1>
          <p class="sub">
            ค้นหาพนักงานแล้วกดแก้ไข เพื่อแก้ข้อมูลส่วนตัว ดูเลขบัตรประชาชนเต็ม
            และกำหนดโควตาวันลารายปี หรือส่งออกรายชื่อเป็นไฟล์ Excel
          </p>
          <p class="audit">
            <span class="material-symbols-outlined" aria-hidden="true">history</span>
            <span>การแก้ไขและการดูเลขบัตรเต็มทุกครั้งจะถูกบันทึกไว้ในประวัติระบบ</span>
          </p>
        </div>
        <RouterLink to="/hr/employees/import" class="link">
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
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: linear-gradient(150deg, #4f46e5, #4338ca);
  box-shadow: 0 10px 22px rgba(67, 56, 202, 0.28);
  color: #ffffff;
  font-size: 30px;
}

.head-copy {
  flex: 1 1 320px;
  min-width: 0;
}

.title {
  font-family: 'Prompt', sans-serif;
  font-size: 30px;
  font-weight: 600;
  line-height: 1.2;
  color: #1e1b4b;
  margin: 0 0 6px;
}

.sub {
  margin: 0 0 12px;
  max-width: 62ch;
  font-size: 16px;
  color: #334155;
  line-height: 1.55;
}

.audit {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 8px 12px;
  border-radius: 12px;
  background: #eef2ff;
  color: #1e1b4b;
  font-size: 14px;
  line-height: 1.5;
}

.audit .material-symbols-outlined {
  flex: none;
  color: #4338ca;
  font-size: 18px;
}

.link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 10px 14px;
  border: 1px solid rgba(30, 27, 75, 0.52);
  border-radius: 12px;
  background: #ffffff;
  color: #4338ca;
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
}

.link .material-symbols-outlined {
  font-size: 20px;
}

@media (hover: hover) and (pointer: fine) {
  .link:hover {
    background: #eef2ff;
  }
}

@media (max-width: 640px) {
  .head-mark {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    font-size: 24px;
  }

  .head-copy {
    flex-basis: 200px;
  }

  .title {
    font-size: 28px;
  }

  .link {
    width: 100%;
  }
}
</style>
