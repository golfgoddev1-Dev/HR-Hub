<script setup>
import ServiceUnavailableNotice from './components/ServiceUnavailableNotice.vue'
import { sessionNotice } from './api.js'
</script>

<template>
  <v-app>
    <!-- Inert while the notice is up: nothing behind it can be clicked, tabbed
         into or read by a screen reader. -->
    <v-main :inert="sessionNotice ? true : undefined">
      <RouterView />
    </v-main>
    <ServiceUnavailableNotice v-if="sessionNotice" />
  </v-app>
</template>
