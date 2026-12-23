<script lang="ts">
import { save } from './save'

/* Кириллица и эмодзи 🚀 перед находкой: позиция считается не в байтах. */ save('обычный блок')
</script>

<script setup lang="ts">
import { onMounted } from 'vue'

defineProps<{ title: string }>()
const label = '🚀 ракета'; save(label)
const parsed = JSON.parse('{}') as { id: number }
onMounted(() => {
  console.log(parsed.id)
})
</script>

<template>
  <button @click="save(title)">{{ parsed.id }}</button>
  <button @click="() => { save(title) }">{{ label }}</button>
</template>
