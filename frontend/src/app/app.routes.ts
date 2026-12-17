import { Routes } from '@angular/router';

import { MainPage } from './features/main-page/main-page';
import { Auth } from './features/auth/auth';
import { PanelRedirect } from './features/panel/panel-redirect';
import { authGuard } from './core/auth.guard';
import { loginRedirectGuard } from './core/flow.guard';
import { activeMatchGuard } from './core/active-match.service';

export const routes: Routes = [
  { path: 'panel', component: PanelRedirect },
  // Dibuka lewat URL saja; tidak ditautkan dari UI game dan tidak membutuhkan sesi pemain.
  {
    path: 'dokumentasi',
    loadComponent: () =>
      import('./features/documentation/documentation').then((module) => module.Documentation),
  },
  {
    path: 'dokumentasi/:nama',
    loadComponent: () =>
      import('./features/documentation/documentation').then((module) => module.Documentation),
  },
  { path: 'dokuemntais', redirectTo: '/dokumentasi', pathMatch: 'full' },
  { path: '', redirectTo: '/login', pathMatch: 'full' },
  { path: 'login', component: Auth, canActivate: [activeMatchGuard, loginRedirectGuard] },
  { path: 'main', component: MainPage, canActivate: [authGuard, activeMatchGuard] },
  // Room (lemari skin, grid kursi) dan layar game (aset dan gaya terbesar) dimuat terpisah agar
  // bundle awal login/main tetap di bawah 500 kB; PreloadAllModules mengunduhnya di latar sesudah
  // halaman pertama tampil, jadi pindah ke room tetap tanpa menunggu.
  {
    path: 'lobby',
    loadComponent: () => import('./features/lobby/lobby').then((module) => module.Lobby),
    canActivate: [authGuard, activeMatchGuard],
  },
  {
    path: 'game',
    loadComponent: () => import('./features/game/game').then((module) => module.Game),
    canActivate: [authGuard, activeMatchGuard],
  },
  { path: '**', redirectTo: '/login' },
];
