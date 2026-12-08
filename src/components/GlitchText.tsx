export default function GlitchText({ children, className = "" }: { children: string; className?: string }) {
  return (
    <span className={`glitch ${className}`} data-text={children}>
      {children}
    </span>
  );
}
