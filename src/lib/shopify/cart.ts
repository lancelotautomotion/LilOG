import { shopifyFetch } from "./client";

/** Cookie httpOnly qui porte l'identifiant du panier (voir cart-actions). */
export const CART_COOKIE = "lilog_cart_id";
import { extractSizeValue } from "./products";
import {
  CART_BUYER_IDENTITY_UPDATE_MUTATION,
  CART_CREATE_MUTATION,
  CART_LINES_ADD_MUTATION,
  CART_LINES_REMOVE_MUTATION,
  CART_LINES_UPDATE_MUTATION,
  GET_CART_QUERY,
} from "./queries";
import type {
  Cart,
  CartBuyerIdentityUpdateResponse,
  CartCreateResponse,
  CartLinesAddResponse,
  CartLinesRemoveResponse,
  CartLinesUpdateResponse,
  CartResponse,
  ShopifyCartNode,
} from "./types";

export function mapCart(node: ShopifyCartNode): Cart {
  return {
    id: node.id,
    checkoutUrl: node.checkoutUrl,
    totalQuantity: node.totalQuantity,
    subtotal: Number(node.cost.subtotalAmount.amount),
    currency: node.cost.subtotalAmount.currencyCode,
    lines: node.lines.edges.map((e) => ({
      id: e.node.id,
      variantId: e.node.merchandise.id,
      quantity: e.node.quantity,
      title: e.node.merchandise.product.title,
      variantTitle: e.node.merchandise.title !== "Default Title" ? e.node.merchandise.title : "",
      handle: e.node.merchandise.product.handle,
      price: Number(e.node.merchandise.price.amount),
      image: e.node.merchandise.image?.url ?? "",
      available: e.node.merchandise.availableForSale,
      vendor: e.node.merchandise.product.vendor ?? "",
      productType: e.node.merchandise.product.productType ?? "",
      etat: e.node.merchandise.product.etat?.value ?? null,
      size: extractSizeValue(e.node.merchandise.product.sizeMeta, e.node.merchandise.product.options),
      isGiftCard: e.node.merchandise.product.isGiftCard === true,
      requiresShipping: e.node.merchandise.requiresShipping !== false,
    })),
  };
}

export async function getCartNode(cartId: string): Promise<ShopifyCartNode | null> {
  const data = await shopifyFetch<CartResponse>(GET_CART_QUERY, { cartId }, 0);
  return data.cart;
}

export async function getCart(cartId: string): Promise<Cart | null> {
  const node = await getCartNode(cartId);
  return node ? mapCart(node) : null;
}

/** One line of a cart mutation : several can go in a single round-trip. */
export interface CartLineInput {
  variantId: string;
  quantity: number;
  /**
   * Attributs libres attachés à la ligne, repris tels quels par Shopify sur
   * la commande. C'est par là que passent les informations de licence de la
   * carte cadeau (courriel du bénéficiaire, message), qui appartiennent à la
   * ligne et non au panier : deux cartes dans un même panier ont chacune leur
   * destinataire.
   */
  attributes?: { key: string; value: string }[];
}

function toMerchandise(lines: CartLineInput[]) {
  return lines.map((l) => ({
    merchandiseId: l.variantId,
    quantity: l.quantity,
    /* Une liste vide serait acceptée mais inutile : on n'envoie la clé que
       lorsqu'il y a effectivement quelque chose à joindre. */
    ...(l.attributes?.length ? { attributes: l.attributes } : {}),
  }));
}

export async function createCartWithLines(
  lines: CartLineInput[],
  customerAccessToken?: string | null,
): Promise<Cart> {
  const data = await shopifyFetch<CartCreateResponse>(
    CART_CREATE_MUTATION,
    {
      lines: toMerchandise(lines),
      ...(customerAccessToken && { buyerIdentity: { customerAccessToken } }),
    },
    0,
  );
  const { cart, userErrors } = data.cartCreate;
  if (!cart || userErrors.length > 0) throw new Error(userErrors[0]?.message ?? "Failed to create cart");
  return mapCart(cart);
}

export async function createCart(
  variantId: string,
  quantity = 1,
  customerAccessToken?: string | null,
): Promise<Cart> {
  return createCartWithLines([{ variantId, quantity }], customerAccessToken);
}

/* Associe le panier au client Shopify connecté, condition pour que la
   commande finale apparaisse dans son historique de commandes. */
export async function cartBuyerIdentityUpdate(cartId: string, customerAccessToken: string): Promise<Cart> {
  const data = await shopifyFetch<CartBuyerIdentityUpdateResponse>(
    CART_BUYER_IDENTITY_UPDATE_MUTATION,
    { cartId, buyerIdentity: { customerAccessToken } },
    0,
  );
  const { cart, userErrors } = data.cartBuyerIdentityUpdate;
  if (!cart) throw new Error(userErrors[0]?.message ?? "Failed to link cart to customer");
  return mapCart(cart);
}

export async function addCartLines(cartId: string, lines: CartLineInput[]): Promise<Cart> {
  const data = await shopifyFetch<CartLinesAddResponse>(
    CART_LINES_ADD_MUTATION,
    { cartId, lines: toMerchandise(lines) },
    0,
  );
  const { cart, userErrors } = data.cartLinesAdd;
  if (!cart || userErrors.length > 0) throw new Error(userErrors[0]?.message ?? "Failed to add to cart");
  return mapCart(cart);
}

export async function addCartLine(cartId: string, variantId: string, quantity = 1): Promise<Cart> {
  return addCartLines(cartId, [{ variantId, quantity }]);
}

export async function updateCartLine(cartId: string, lineId: string, quantity: number): Promise<Cart> {
  const data = await shopifyFetch<CartLinesUpdateResponse>(
    CART_LINES_UPDATE_MUTATION,
    { cartId, lines: [{ id: lineId, quantity }] },
    0,
  );
  const { cart, userErrors } = data.cartLinesUpdate;
  if (!cart) throw new Error(userErrors[0]?.message ?? "Failed to update cart");
  return mapCart(cart);
}

export async function removeCartLine(cartId: string, lineId: string): Promise<Cart> {
  const data = await shopifyFetch<CartLinesRemoveResponse>(
    CART_LINES_REMOVE_MUTATION,
    { cartId, lineIds: [lineId] },
    0,
  );
  const { cart, userErrors } = data.cartLinesRemove;
  if (!cart) throw new Error(userErrors[0]?.message ?? "Failed to remove cart line");
  return mapCart(cart);
}

/* ── Attribution : d'où venait la visite qui a mené au paiement ─────────
   Posé sur le panier au moment du départ vers le paiement, l'attribut
   suit le panier jusqu'à la commande (`customAttributes` côté Admin),
   où le tableau de bord le relit pour ventiler le chiffre d'affaires par
   canal. Préfixé `_` : Shopify ne l'affiche pas à la cliente.
   Rien d'autre que le canal (« social:instagram ») n'y est écrit.

   Seul attribut de niveau panier du site : `cartAttributesUpdate`
   remplace la liste entière, ce qui serait à revoir le jour où un autre
   attribut de panier apparaîtrait. Mutation : jamais rejouée (shopifyFetch). */
export const SOURCE_ATTRIBUTE = "_lilog_source";

const CART_ATTRIBUTES_UPDATE_MUTATION = /* GraphQL */ `
  mutation cartAttributesUpdate($cartId: ID!, $attributes: [AttributeInput!]!) {
    cartAttributesUpdate(cartId: $cartId, attributes: $attributes) {
      cart { id }
      userErrors { message }
    }
  }
`;

export async function setCartSourceAttribute(cartId: string, source: string): Promise<void> {
  const data = await shopifyFetch<{
    cartAttributesUpdate: { cart: { id: string } | null; userErrors: { message: string }[] };
  }>(CART_ATTRIBUTES_UPDATE_MUTATION, { cartId, attributes: [{ key: SOURCE_ATTRIBUTE, value: source }] }, 0);
  const { cart, userErrors } = data.cartAttributesUpdate;
  if (!cart || userErrors.length) throw new Error(userErrors[0]?.message ?? "cartAttributesUpdate failed");
}
