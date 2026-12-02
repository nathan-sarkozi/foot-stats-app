import type { ReactNode } from 'react'
import FootStatsBrand from './FootStatsBrand'
import s from './auth-frame.module.css'

export default function AuthFrame({ children, mode }: { children: ReactNode; mode: 'login' | 'register' }) {
  return <main className={s.frame}>
    <div className={s.shell}>
      <div className={s.formColumn}>
        <FootStatsBrand href="/" />
        <h1>{mode === 'login' ? 'Connexion' : 'Inscription'}</h1>
        {children}
      </div>
    </div>
  </main>
}
