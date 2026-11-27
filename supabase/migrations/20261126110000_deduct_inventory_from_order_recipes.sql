-- Deduct ingredient quantities when order items are added.
-- Orders without any configured recipes continue to work without a deduction.

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_order(
  p_order_id bigint,
  p_require_recipe boolean DEFAULT false
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_number text;
  v_order_status text;
  v_line record;
  v_requested_variant text;
  v_effective_variant text;
  v_has_recipe boolean;
  v_any_recipe boolean := false;
  v_missing_recipe boolean := false;
  v_requirement record;
  v_quantity_before numeric;
  v_quantity_after numeric;
  v_cost_per_unit numeric;
  v_inventory_name text;
  v_inventory_unit text;
BEGIN
  SELECT restaurant_order.order_number, restaurant_order.status
    INTO v_order_number, v_order_status
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % was not found.', p_order_id;
  END IF;

  IF v_order_status = 'Cancelled' THEN
    RAISE EXCEPTION 'Cancelled orders cannot deduct inventory.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.inventory_transactions AS transaction_row
    WHERE transaction_row.order_id = p_order_id
      AND transaction_row.transaction_type = 'order_deduction'
  ) THEN
    RETURN 'already_deducted';
  END IF;

  -- If a menu item has at least one recipe, require a matching portion recipe.
  -- Items with no recipes remain valid and simply do not change inventory yet.
  FOR v_line IN
    SELECT order_item.menu_item_id, order_item.item_name
    FROM public.order_items AS order_item
    WHERE order_item.order_id = p_order_id
      AND order_item.menu_item_id IS NOT NULL
    ORDER BY order_item.id
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM public.recipe_items AS recipe
      WHERE recipe.menu_item_id = v_line.menu_item_id
    ) INTO v_has_recipe;

    IF NOT v_has_recipe THEN
      v_missing_recipe := true;
      CONTINUE;
    END IF;

    v_any_recipe := true;
    v_requested_variant := COALESCE(
      substring(v_line.item_name FROM '\((Small|Medium|Large|XL)\)$'),
      ''
    );

    IF v_requested_variant <> '' AND EXISTS (
      SELECT 1
      FROM public.recipe_items AS recipe
      WHERE recipe.menu_item_id = v_line.menu_item_id
        AND recipe.variant_size = v_requested_variant
    ) THEN
      v_effective_variant := v_requested_variant;
    ELSE
      v_effective_variant := '';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.recipe_items AS recipe
      WHERE recipe.menu_item_id = v_line.menu_item_id
        AND recipe.variant_size = v_effective_variant
    ) THEN
      RAISE EXCEPTION 'Recipe amounts are missing for menu item "%" and portion "%".',
        v_line.item_name,
        COALESCE(NULLIF(v_requested_variant, ''), 'Standard');
    END IF;
  END LOOP;

  IF p_require_recipe AND v_missing_recipe THEN
    RAISE EXCEPTION 'Inventory was not changed because at least one ordered menu item has no recipe yet.';
  END IF;

  IF v_missing_recipe THEN
    RETURN 'recipes_incomplete';
  END IF;

  IF p_require_recipe AND NOT v_any_recipe THEN
    RAISE EXCEPTION 'This order has no recipe ingredients configured yet.';
  END IF;

  IF NOT v_any_recipe THEN
    RETURN 'no_recipe';
  END IF;

  FOR v_requirement IN
    WITH order_lines AS (
      SELECT
        order_item.menu_item_id,
        order_item.quantity,
        COALESCE(
          substring(order_item.item_name FROM '\((Small|Medium|Large|XL)\)$'),
          ''
        ) AS requested_variant
      FROM public.order_items AS order_item
      WHERE order_item.order_id = p_order_id
        AND order_item.menu_item_id IS NOT NULL
    ),
    effective_lines AS (
      SELECT
        order_line.menu_item_id,
        order_line.quantity,
        CASE
          WHEN order_line.requested_variant <> '' AND EXISTS (
            SELECT 1
            FROM public.recipe_items AS exact_recipe
            WHERE exact_recipe.menu_item_id = order_line.menu_item_id
              AND exact_recipe.variant_size = order_line.requested_variant
          ) THEN order_line.requested_variant
          ELSE ''
        END AS variant_size
      FROM order_lines AS order_line
    )
    SELECT
      recipe.inventory_item_id,
      sum(recipe.quantity * effective_line.quantity)::numeric AS quantity_to_deduct
    FROM effective_lines AS effective_line
    JOIN public.recipe_items AS recipe
      ON recipe.menu_item_id = effective_line.menu_item_id
     AND recipe.variant_size = effective_line.variant_size
    GROUP BY recipe.inventory_item_id
    ORDER BY recipe.inventory_item_id
  LOOP
    SELECT
      inventory_item.item_name,
      inventory_item.unit,
      inventory_item.quantity,
      inventory_item.cost_per_unit
    INTO
      v_inventory_name,
      v_inventory_unit,
      v_quantity_before,
      v_cost_per_unit
    FROM public.inventory AS inventory_item
    WHERE inventory_item.id = v_requirement.inventory_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'An ingredient in the recipe no longer exists in inventory.';
    END IF;

    IF v_quantity_before < v_requirement.quantity_to_deduct THEN
      RAISE EXCEPTION 'Not enough stock for "%": need % %, but only % % is available.',
        v_inventory_name,
        v_requirement.quantity_to_deduct,
        v_inventory_unit,
        v_quantity_before,
        v_inventory_unit;
    END IF;

    v_quantity_after := v_quantity_before - v_requirement.quantity_to_deduct;

    UPDATE public.inventory
    SET quantity = v_quantity_after,
        updated_at = now()
    WHERE id = v_requirement.inventory_item_id;

    INSERT INTO public.inventory_transactions (
      inventory_item_id,
      order_id,
      order_number,
      transaction_type,
      quantity_change,
      quantity_before,
      quantity_after,
      unit_cost,
      reason
    ) VALUES (
      v_requirement.inventory_item_id,
      p_order_id,
      v_order_number,
      'order_deduction',
      -v_requirement.quantity_to_deduct,
      v_quantity_before,
      v_quantity_after,
      v_cost_per_unit,
      'Recipe ingredients used for order ' || v_order_number
    );
  END LOOP;

  RETURN 'deducted';
END;
$$;

GRANT EXECUTE ON FUNCTION public.deduct_inventory_for_order(bigint, boolean)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.deduct_inventory_after_order_items_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id bigint;
BEGIN
  FOR v_order_id IN
    SELECT DISTINCT inserted_order_item.order_id
    FROM new_order_items AS inserted_order_item
    WHERE inserted_order_item.order_id IS NOT NULL
  LOOP
    PERFORM public.deduct_inventory_for_order(v_order_id, false);
  END LOOP;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS deduct_recipe_inventory_after_order_items_insert
  ON public.order_items;

CREATE TRIGGER deduct_recipe_inventory_after_order_items_insert
AFTER INSERT ON public.order_items
REFERENCING NEW TABLE AS new_order_items
FOR EACH STATEMENT
EXECUTE FUNCTION public.deduct_inventory_after_order_items_insert();
