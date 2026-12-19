export type Shipping = { name: string; email: string; postcode: string };

export function validateShipping(form: Shipping): string[] {
  const errors: string[] = [];
  if (!form.name.trim()) errors.push('Enter your name.');
  if (!/^\S+@\S+\.\S+$/.test(form.email)) errors.push('Enter a valid email.');
  if (!/^\d{5}$/.test(form.postcode)) errors.push('Enter a 5-digit postcode.');
  return errors;
}

export type Contact = { email: string; topic: string; message: string };

export function validateContact(form: Contact): string[] {
  const errors: string[] = [];
  if (!/^\S+@\S+\.\S+$/.test(form.email)) errors.push('Enter a valid email.');
  if (!form.topic) errors.push('Pick a topic.');
  if (form.message.trim().length < 10) errors.push('Tell us a little more (10 characters or more).');
  return errors;
}
