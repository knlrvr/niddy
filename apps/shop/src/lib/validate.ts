export type Shipping = { name: string; email: string; postcode: string };

export function validateShipping(form: Shipping): string[] {
  const errors: string[] = [];
  if (!form.name.trim()) errors.push('Enter your name.');
  if (!/^\S+@\S+\.\S+$/.test(form.email)) errors.push('Enter a valid email.');
  if (!/^\d{5}$/.test(form.postcode)) errors.push('Enter a 5-digit postcode.');
  return errors;
}
