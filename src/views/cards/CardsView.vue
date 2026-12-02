<script setup>
const router = useRouter()
const gameSrc = `${import.meta.env.BASE_URL}100bcards/index.html`

onMounted(() => {
  document.title = '1 in 100 Billion'
})

onBeforeUnmount(() => {
  document.title = 'peeeng · 个人站'
})

function goHome() {
  router.push('/')
}
</script>

<template>
  <main class="cards">
    <header class="cards__bar">
      <button type="button" class="cards__back" @click="goHome">返回</button>
      <p class="cards__mark">peeeng</p>
    </header>
    <iframe
      class="cards__frame"
      title="1 in 100 Billion"
      :src="gameSrc"
      allow="fullscreen"
    ></iframe>
  </main>
</template>

<style scoped lang="less">
@import './cards.less';
</style>
