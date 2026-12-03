import { AddressForm } from "./_components/address-form";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-8 px-5 py-16">
      <div className="flex flex-col gap-3">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">Game day for your whole book</p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Brace</h1>
        <p className="text-lg text-muted">
          The jobs report, the Fed and CPI move your perps in minutes. Brace shows the modeled odds that each
          event liquidates each of your Phoenix positions, next to the same window on a quiet day.
        </p>
      </div>
      <AddressForm />
    </main>
  );
}
