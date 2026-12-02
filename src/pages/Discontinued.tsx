import { motion } from "framer-motion";

/**
 * Única superfície pública do Hub após descontinuação.
 * Sem links de login / cadastro / menção a rotas de sign-in.
 */
export default function Discontinued() {
  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-brand-navy px-6 py-16 text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            "radial-gradient(ellipse 80% 50% at 20% 10%, hsl(var(--brand-cyan) / 0.35), transparent 55%)," +
            "radial-gradient(ellipse 70% 45% at 90% 85%, hsl(var(--brand-pink) / 0.22), transparent 50%)," +
            "linear-gradient(160deg, hsl(var(--brand-navy)) 0%, #021a22 100%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23ffffff' fill-opacity='1'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E\")",
        }}
      />

      <motion.div
        className="relative z-10 mx-auto flex max-w-md flex-col items-center text-center"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      >
        <motion.img
          src="/logo.png"
          alt="Fantasy 2 comunidade"
          className="mb-8 h-28 w-28 rounded-full object-cover shadow-[0_0_40px_hsl(var(--brand-cyan)/0.25)]"
          initial={{ scale: 0.92, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.08, duration: 0.5 }}
        />

        <motion.p
          className="mb-3 text-xs font-semibold uppercase tracking-[0.22em] text-brand-gold/90"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.2, duration: 0.4 }}
        >
          Fantasy 2 Hub
        </motion.p>

        <motion.h1
          className="mb-4 text-3xl font-semibold leading-tight tracking-tight text-white sm:text-4xl"
          style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.28, duration: 0.45 }}
        >
          Encerramos esta jornada
        </motion.h1>

        <motion.p
          className="mb-8 text-base leading-relaxed text-white/75"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.4, duration: 0.45 }}
        >
          O Fantasy 2 Hub foi descontinuado. Obrigado a quem acompanhou pautas, avisos e o dia a
          dia do condomínio por aqui.
        </motion.p>

        <motion.p
          className="rounded-lg border border-white/10 bg-white/5 px-5 py-4 text-lg font-medium italic text-brand-gold"
          style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.55, duration: 0.5 }}
        >
          Até mais e obrigado pelos peixes
        </motion.p>
      </motion.div>
    </div>
  );
}
