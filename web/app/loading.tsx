import { ThetaLoader } from '@/components/showcase/theta-mark';

// Mientras una interfaz lee sus datos (Parquet o Supabase), en lugar de la página anterior a medias.
export default function Loading() {
  return <ThetaLoader />;
}
