import { ReturnStatus } from '../../components/return-status';
import { ReturnsForm } from '../../components/returns-form';

export default function ReturnsPage() {
  return (
    <>
      <h1>Returns</h1>
      <ReturnsForm />
      <h2>Already sent one?</h2>
      <ReturnStatus />
    </>
  );
}
