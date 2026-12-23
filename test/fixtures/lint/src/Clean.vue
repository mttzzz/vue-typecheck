<script setup lang="ts">
import { useTemplateRef } from 'vue'

import { save } from './save'

const form = useTemplateRef('form')
const emit = defineEmits<{ done: [size: number] }>()

async function submit(): Promise<void> {
  emit('done', await save(form.value?.name ?? 'имя'))
}
void submit()
</script>

<template>
  <form ref="form" @submit.prevent="submit" />
</template>
