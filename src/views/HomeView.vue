<script setup>
const router = useRouter()

const marqueeText = Array.from({ length: 14 }, () => 'peeeng').join(' · ')
const rows = Array.from({ length: 12 }, (_, index) => ({
  id: index,
  reverse: index % 2 === 1,
  duration: `${26 + (index % 5) * 3}s`,
}))

function goPanorama() {
  router.push('/360')
}

function goShooter() {
  router.push('/shoot')
}

function goRacer() {
  router.push('/race')
}

function goMetro() {
  router.push('/metro')
}

function goCards() {
  router.push('/cards')
}
</script>

<template>
  <section class="home" aria-label="个人站首页">
    <div class="home__brand" aria-hidden="true">
      <span class="home__brand-text">peeeng</span>
    </div>

    <div class="home__fx" aria-hidden="true">
      <div class="home__field">
        <div v-for="row in rows" :key="row.id" class="home__marquee">
          <div
            class="home__track"
            :class="{ 'home__track--reverse': row.reverse }"
            :style="{ animationDuration: row.duration }"
          >
            <span>{{ marqueeText }}</span>
            <span>{{ marqueeText }}</span>
          </div>
        </div>
      </div>
      <div class="home__veil"></div>
    </div>

    <div class="home__stage">
      <h1 class="home__title">这是我的个人站</h1>
      <p class="home__desc">放作品、记想法，偶尔做一点小小的实验。</p>
      <div class="home__cta">
        <button type="button" class="home__btn home__btn--solid" @click="goPanorama">
          逛逛 360° 全景
        </button>
        <button type="button" class="home__btn home__btn--ghost" @click="goShooter">
          玩靶场射击
        </button>
        <button type="button" class="home__btn home__btn--ghost" @click="goRacer">
          玩夜间赛道
        </button>
        <button type="button" class="home__btn home__btn--ghost" @click="goMetro">
          算地铁涨价
        </button>
        <button type="button" class="home__btn home__btn--ghost" @click="goCards">
          玩百亿抽卡
        </button>
        <a
          class="home__btn home__btn--ghost"
          href="https://github.com/LiJiaPeng001"
          target="_blank"
          rel="noopener"
        >
          GitHub
        </a>
      </div>
    </div>
  </section>
</template>

<style scoped lang="less">
.home {
  --bg: #000;
  --fg: #fff;
  --muted: rgba(255, 255, 255, 0.62);
  --line: rgba(255, 255, 255, 0.22);
  --font-brand: 'Avenir Next', Avenir, 'Segoe UI', 'Trebuchet MS', sans-serif;
  --font-display: 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif;
  --font-body: 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;

  position: relative;
  height: 100dvh;
  min-height: 100vh;
  overflow: hidden;
  color: var(--fg);
  background: var(--bg);
  font-family: var(--font-body);
}

.home__brand {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  overflow: visible;
  padding: 1.2rem clamp(1.25rem, 4vw, 3rem) 1.15rem;
  pointer-events: none;
  user-select: none;
}

.home__brand-text {
  display: inline-block;
  overflow: visible;
  padding: 0.04em 0.02em 0.1em;
  font-family: var(--font-brand);
  font-size: 1.28rem;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.06em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
}

.home__fx {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

.home__field {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 140%;
  height: 112%;
  display: flex;
  flex-direction: column;
  justify-content: space-evenly;
  gap: 0.08em;
  padding: 0.35em 0;
  box-sizing: border-box;
  color: rgba(255, 255, 255, 0.22);
  font-family: var(--font-brand);
  font-size: clamp(2.4rem, 6.2vw, 4.8rem);
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.25;
  text-transform: lowercase;
  user-select: none;
  transform: translate(-50%, -50%) rotate(-6deg);
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    rgba(0, 0, 0, 0.35) 8%,
    rgba(0, 0, 0, 0.85) 28%,
    #000 50%,
    rgba(0, 0, 0, 0.85) 72%,
    rgba(0, 0, 0, 0.35) 92%,
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    rgba(0, 0, 0, 0.35) 8%,
    rgba(0, 0, 0, 0.85) 28%,
    #000 50%,
    rgba(0, 0, 0, 0.85) 72%,
    rgba(0, 0, 0, 0.35) 92%,
    transparent 100%
  );
}

.home__marquee {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  overflow: visible;
  white-space: nowrap;
  line-height: 1.25;
  padding: 0.06em 0;
}

.home__track {
  display: inline-flex;
  width: max-content;
  will-change: transform;
  animation: home-marquee 28s linear infinite;
}

.home__track--reverse {
  animation-direction: reverse;
}

.home__track span {
  display: inline-block;
  padding-right: 1.1em;
}

.home__veil {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 62% 48% at 50% 48%, rgba(0, 0, 0, 0.2), rgba(0, 0, 0, 0.72) 75%),
    linear-gradient(180deg, rgba(0, 0, 0, 0.5) 0%, transparent 22%, transparent 78%, rgba(0, 0, 0, 0.55) 100%);
}

.home__stage {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 5rem 1.5rem 4rem;
  text-align: center;
}

.home__title {
  margin: 0;
  max-width: 16em;
  font-family: var(--font-display);
  font-size: clamp(2.5rem, 6.8vw, 4.6rem);
  font-weight: 400;
  line-height: 1.3;
  letter-spacing: 0.14em;
  animation: home-fade-up 1s ease 0.08s both;
}

.home__desc {
  margin: 1.35rem 0 0;
  max-width: 26rem;
  font-family: var(--font-body);
  font-size: clamp(0.98rem, 2vw, 1.08rem);
  font-weight: 400;
  line-height: 1.85;
  color: var(--muted);
  letter-spacing: 0.06em;
  animation: home-fade-up 1s ease 0.18s both;
}

.home__cta {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.85rem;
  margin-top: 2.2rem;
  animation: home-fade-up 1s ease 0.28s both;
}

.home__btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 9.5rem;
  padding: 0.78rem 1.35rem;
  border-radius: 999px;
  font-family: var(--font-brand);
  font-size: 0.95rem;
  font-weight: 500;
  letter-spacing: 0.1em;
  text-decoration: none;
  cursor: pointer;
  transition:
    background 0.25s ease,
    color 0.25s ease,
    border-color 0.25s ease,
    opacity 0.25s ease;
}

.home__btn--solid {
  border: 1px solid var(--fg);
  background: var(--fg);
  color: #000;
}

.home__btn--solid:hover {
  opacity: 0.88;
}

.home__btn--ghost {
  border: 1px solid var(--line);
  background: transparent;
  color: var(--fg);
}

.home__btn--ghost:hover {
  border-color: rgba(255, 255, 255, 0.5);
  background: rgba(255, 255, 255, 0.06);
}

@keyframes home-marquee {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(-50%);
  }
}

@keyframes home-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes home-fade-up {
  from {
    opacity: 0;
    transform: translateY(14px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .home__track {
    animation: none;
  }

  .home__title,
  .home__desc,
  .home__cta {
    animation: none;
  }

  .home__btn {
    transition: none;
  }
}
</style>
