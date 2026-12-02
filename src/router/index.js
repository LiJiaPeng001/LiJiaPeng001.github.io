import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '@/views/HomeView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView,
    },
    {
      path: '/360',
      name: 'panorama',
      component: () => import('@/views/panorama/PanoramaView.vue'),
    },
    {
      path: '/shoot',
      name: 'shooter',
      component: () => import('@/views/shooter/ShooterView.vue'),
    },
    {
      path: '/race',
      name: 'racer',
      component: () => import('@/views/racer/RacerView.vue'),
    },
    {
      path: '/metro',
      name: 'metro',
      component: () => import('@/views/metro/MetroFareView.vue'),
    },
    {
      path: '/cards',
      name: 'cards',
      component: () => import('@/views/cards/CardsView.vue'),
    },
  ],
})

export default router
