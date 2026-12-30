export default function PlatformLoading() {
  return (
    <div role="status" className="animate-pulse space-y-6">
      <span className="sr-only">Cargando el panel…</span>
      <div className="h-10 w-2/3 max-w-sm rounded bg-tabaco/10" />
      <div className="h-12 rounded-2xl bg-tabaco/10" />
      <div className="h-32 rounded-3xl bg-tabaco/10" />
      <div className="h-32 rounded-3xl bg-tabaco/10" />
    </div>
  );
}
