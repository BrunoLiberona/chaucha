# Payments App

Aplicación personal de finanzas para registrar gastos, ingresos, deudas, cuotas, cobros recurrentes y presupuestos. Sincronización en tiempo real entre dispositivos.

## Stack

- **Frontend:** React + TypeScript + Vite
- **Estilos:** Tailwind CSS v4
- **Estado:** Zustand
- **Formularios:** React Hook Form + Zod
- **Backend / Auth / Realtime:** Supabase
- **Mobile:** Capacitor (iOS + Android) — próximamente
- **Desktop:** Tauri — próximamente

## Funcionalidades planificadas

- [ ] Autenticación (email/password, magic link)
- [ ] Registro de transacciones (gastos, ingresos, deudas, cuotas)
- [ ] Cobros y gastos recurrentes
- [ ] Presupuestos por categoría
- [ ] Dashboard con resumen y gráficos
- [ ] Sincronización en tiempo real entre dispositivos
- [ ] Soporte multi-moneda
- [ ] Exportación de datos

## Setup local

1. Clonar el repo
2. Copiar `.env.example` a `.env` y completar con las credenciales de Supabase
3. Instalar dependencias

```bash
npm install
```

4. Correr en modo desarrollo

```bash
npm run dev
```

## Variables de entorno

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key-here
```

Obtené estos valores desde el dashboard de tu proyecto en [supabase.com](https://supabase.com).
