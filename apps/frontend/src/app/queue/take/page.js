import { Suspense } from 'react';
import TakeTicketForm from '../../../components/queue/TakeTicketForm.js';

// Public: take a queue number without an account (CC039). Suspense wraps the form because it reads
// ?office= (Service-First Ticketing's office QR pre-filter) via useSearchParams.
export default function TakeTicketPage() {
  return (
    <Suspense fallback={null}>
      <TakeTicketForm />
    </Suspense>
  );
}
