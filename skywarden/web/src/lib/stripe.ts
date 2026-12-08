import Stripe from "stripe";
import { need } from "./env";

let client: Stripe | null = null;
export function stripe(): Stripe {
  return (client ??= new Stripe(need("STRIPE_SECRET_KEY")));
}
