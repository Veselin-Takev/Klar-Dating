import { motion, AnimatePresence } from "motion/react";

const PARTICLES = Array.from({ length: 40 }, (_, i) => {
  const angle = i * 2.399963229728653; // Golden angle spread
  const radius = 90 + (i % 8) * 32;
  return {
    id: i,
    x: Math.round(Math.cos(angle) * radius),
    y: Math.round(Math.sin(angle) * radius),
    size: 3 + (i % 4) * 2,
  };
});

export function CoachParticles({ trigger }: { trigger: boolean }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center overflow-hidden">
      <AnimatePresence>
        {trigger && PARTICLES.map((p) => (
          <motion.div
            key={p.id}
            initial={{ opacity: 1, scale: 0, x: 0, y: 0 }}
            animate={{
              opacity: 0,
              scale: 1,
              x: p.x,
              y: p.y
            }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.5, ease: "easeOut" }}
            className="absolute rounded-full bg-brand dark:bg-brand-light"
            style={{
              width: p.size,
              height: p.size,
              filter: "blur(1px)",
              boxShadow: "0 0 10px rgba(79, 70, 229, 0.5)"
            }}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}
