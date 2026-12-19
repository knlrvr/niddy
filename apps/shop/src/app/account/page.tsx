import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AccountTabs } from '../../components/account-tabs';
import { SignOutButton } from '../../components/sign-out-button';
import { signedInAs } from '../../lib/session';

export default async function AccountPage() {
  const name = await signedInAs();
  if (!name) redirect('/account/login');
  return (
    <>
      <h1 id="account-greeting">Hello, {name}</h1>
      <AccountTabs />
      <p>
        <Link href="/account/orders" id="to-orders">
          Past orders
        </Link>
      </p>
      <SignOutButton />
    </>
  );
}
