export function priceAfterDiscount(price: number, discountPercentage = 0) {
  return Number((price * (100 - discountPercentage) / 100).toFixed(2));
}
