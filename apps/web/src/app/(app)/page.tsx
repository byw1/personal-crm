import { redirect } from 'next/navigation';

// The Today screen will live here. Until then, home is the people list.
export default function Home() {
  redirect('/people');
}
