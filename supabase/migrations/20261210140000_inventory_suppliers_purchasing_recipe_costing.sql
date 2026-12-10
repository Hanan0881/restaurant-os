-- Inventory suppliers, purchasing, receiving, supplier payments and recipe cost reporting.
-- Additive only: this migration does not rewrite existing quantities, transactions, recipes or orders.

DO $$
BEGIN
  IF to_regclass('public.restaurants') IS NULL
     OR to_regclass('public.inventory') IS NULL
     OR to_regclass('public.inventory_transactions') IS NULL
     OR to_regclass('public.recipe_items') IS NULL
     OR to_regclass('public.menu_items') IS NULL THEN
    RAISE EXCEPTION 'Supplier and purchasing migration requires the existing restaurant, inventory, transaction, recipe and menu tables.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inventory' AND column_name='restaurant_id')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inventory' AND column_name='cost_per_unit')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inventory_transactions' AND column_name='inventory_item_id') THEN
    RAISE EXCEPTION 'Existing inventory schema does not match the expected tenant-aware schema.';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  supplier_name text NOT NULL CHECK (length(btrim(supplier_name)) BETWEEN 1 AND 160),
  contact_person text,
  phone text,
  email text,
  address text,
  tax_registration_number text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_restaurant_id_id_unique ON public.inventory(restaurant_id,id);

CREATE TABLE IF NOT EXISTS public.supplier_inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  supplier_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  supplier_item_name text,
  purchase_unit text NOT NULL CHECK (length(btrim(purchase_unit)) BETWEEN 1 AND 48),
  inventory_units_per_purchase_unit numeric(18,6) NOT NULL CHECK (inventory_units_per_purchase_unit > 0),
  last_purchase_unit_cost numeric(18,4) CHECK (last_purchase_unit_cost IS NULL OR last_purchase_unit_cost >= 0),
  is_preferred boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, supplier_id) REFERENCES public.suppliers(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES public.inventory(restaurant_id, id) ON DELETE RESTRICT,
  UNIQUE (restaurant_id, supplier_id, inventory_item_id),
  UNIQUE (restaurant_id, id)
);

CREATE TABLE IF NOT EXISTS public.purchase_number_counters (
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  purchase_date date NOT NULL,
  last_number bigint NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  PRIMARY KEY (restaurant_id, purchase_date)
);

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  supplier_id uuid NOT NULL,
  purchase_number text NOT NULL,
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Sent','Partially Received','Received','Cancelled')),
  order_date date NOT NULL DEFAULT current_date,
  expected_delivery_date date,
  subtotal numeric(18,4) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount numeric(18,4) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_amount numeric(18,4) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  additional_charges numeric(18,4) NOT NULL DEFAULT 0 CHECK (additional_charges >= 0),
  grand_total numeric(18,4) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
  notes text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  FOREIGN KEY (restaurant_id, supplier_id) REFERENCES public.suppliers(restaurant_id, id) ON DELETE RESTRICT,
  UNIQUE (restaurant_id, purchase_number),
  UNIQUE (restaurant_id, id)
);

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  purchase_order_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  supplier_inventory_item_id uuid,
  item_description text NOT NULL,
  ordered_quantity numeric(18,4) NOT NULL CHECK (ordered_quantity > 0),
  delivered_quantity numeric(18,4) NOT NULL DEFAULT 0 CHECK (delivered_quantity >= 0),
  accepted_quantity numeric(18,4) NOT NULL DEFAULT 0 CHECK (accepted_quantity >= 0),
  rejected_quantity numeric(18,4) NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
  purchase_unit text NOT NULL,
  inventory_unit text NOT NULL,
  inventory_units_per_purchase_unit numeric(18,6) NOT NULL CHECK (inventory_units_per_purchase_unit > 0),
  unit_cost numeric(18,4) NOT NULL CHECK (unit_cost >= 0),
  discount_amount numeric(18,4) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_amount numeric(18,4) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, purchase_order_id) REFERENCES public.purchase_orders(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES public.inventory(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, supplier_inventory_item_id) REFERENCES public.supplier_inventory_items(restaurant_id, id) ON DELETE RESTRICT,
  CHECK (accepted_quantity + rejected_quantity <= delivered_quantity),
  CHECK (delivered_quantity <= ordered_quantity),
  UNIQUE (restaurant_id, id)
);

CREATE TABLE IF NOT EXISTS public.purchase_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  purchase_order_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  receipt_number text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  supplier_invoice_number text,
  supplier_invoice_date date,
  supplier_invoice_total numeric(22,8) CHECK (supplier_invoice_total IS NULL OR supplier_invoice_total >= 0),
  notes text,
  status text NOT NULL DEFAULT 'Posted' CHECK (status IN ('Posted','Reversed')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, purchase_order_id) REFERENCES public.purchase_orders(restaurant_id, id) ON DELETE RESTRICT,
  UNIQUE (restaurant_id, idempotency_key),
  UNIQUE (restaurant_id, receipt_number),
  UNIQUE (restaurant_id, id)
);

CREATE TABLE IF NOT EXISTS public.purchase_receipt_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  receipt_id uuid NOT NULL,
  purchase_order_item_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  delivered_quantity numeric(18,4) NOT NULL CHECK (delivered_quantity > 0),
  accepted_quantity numeric(18,4) NOT NULL CHECK (accepted_quantity >= 0),
  rejected_quantity numeric(18,4) NOT NULL CHECK (rejected_quantity >= 0),
  purchase_unit text NOT NULL,
  inventory_units_per_purchase_unit numeric(18,6) NOT NULL CHECK (inventory_units_per_purchase_unit > 0),
  landed_unit_cost numeric(18,4) NOT NULL CHECK (landed_unit_cost >= 0),
  rejection_reason text,
  receiving_note text,
  line_cost numeric(18,4) NOT NULL CHECK (line_cost >= 0),
  allocated_invoice_amount numeric(22,8) NOT NULL DEFAULT 0 CHECK (allocated_invoice_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, receipt_id) REFERENCES public.purchase_receipts(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, purchase_order_item_id) REFERENCES public.purchase_order_items(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES public.inventory(restaurant_id, id) ON DELETE RESTRICT,
  CHECK (accepted_quantity + rejected_quantity = delivered_quantity),
  UNIQUE (restaurant_id, id)
);

ALTER TABLE public.purchase_receipt_items
  ADD COLUMN IF NOT EXISTS allocated_invoice_amount numeric(22,8) NOT NULL DEFAULT 0 CHECK (allocated_invoice_amount >= 0),
  ALTER COLUMN allocated_invoice_amount TYPE numeric(22,8) USING allocated_invoice_amount::numeric(22,8);
ALTER TABLE public.purchase_receipts
  ALTER COLUMN supplier_invoice_total TYPE numeric(22,8) USING supplier_invoice_total::numeric(22,8);

CREATE TABLE IF NOT EXISTS public.purchase_receipt_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  receipt_id uuid NOT NULL,
  reversal_number text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  reversed_at timestamptz NOT NULL DEFAULT now(),
  reversed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, receipt_id) REFERENCES public.purchase_receipts(restaurant_id, id) ON DELETE RESTRICT,
  UNIQUE (restaurant_id, receipt_id),
  UNIQUE (restaurant_id, reversal_number),
  UNIQUE (restaurant_id, id)
);

CREATE TABLE IF NOT EXISTS public.purchase_receipt_reversal_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  reversal_id uuid NOT NULL,
  receipt_item_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  reversed_inventory_quantity numeric(18,4) NOT NULL CHECK (reversed_inventory_quantity >= 0),
  reversed_invoice_amount numeric(22,8) NOT NULL CHECK (reversed_invoice_amount >= 0),
  inventory_cost_before numeric(18,4) CHECK (inventory_cost_before IS NULL OR inventory_cost_before >= 0),
  inventory_cost_after numeric(18,4) CHECK (inventory_cost_after IS NULL OR inventory_cost_after >= 0),
  costing_method text NOT NULL DEFAULT 'wac_receipt_ledger_replay' CHECK (costing_method = 'wac_receipt_ledger_replay'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, reversal_id) REFERENCES public.purchase_receipt_reversals(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, receipt_item_id) REFERENCES public.purchase_receipt_items(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES public.inventory(restaurant_id, id) ON DELETE RESTRICT,
  UNIQUE (restaurant_id, receipt_item_id),
  UNIQUE (restaurant_id, id)
);

ALTER TABLE public.purchase_receipt_reversal_items
  ADD COLUMN IF NOT EXISTS inventory_cost_before numeric(18,4) CHECK (inventory_cost_before IS NULL OR inventory_cost_before >= 0),
  ADD COLUMN IF NOT EXISTS inventory_cost_after numeric(18,4) CHECK (inventory_cost_after IS NULL OR inventory_cost_after >= 0),
  ADD COLUMN IF NOT EXISTS costing_method text NOT NULL DEFAULT 'wac_receipt_ledger_replay' CHECK (costing_method = 'wac_receipt_ledger_replay'),
  ALTER COLUMN reversed_invoice_amount TYPE numeric(22,8) USING reversed_invoice_amount::numeric(22,8);

CREATE TABLE IF NOT EXISTS public.inventory_cost_history (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  inventory_item_id bigint NOT NULL,
  receipt_item_id uuid NOT NULL,
  previous_unit_cost numeric(18,4) NOT NULL CHECK (previous_unit_cost >= 0),
  received_unit_cost numeric(18,4) NOT NULL CHECK (received_unit_cost >= 0),
  weighted_average_unit_cost numeric(18,4) CHECK (weighted_average_unit_cost IS NULL OR weighted_average_unit_cost >= 0),
  cost_basis_complete boolean NOT NULL DEFAULT false,
  received_inventory_quantity numeric(18,4) NOT NULL CHECK (received_inventory_quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES public.inventory(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (receipt_item_id) REFERENCES public.purchase_receipt_items(id) ON DELETE RESTRICT,
  UNIQUE (receipt_item_id)
);

CREATE TABLE IF NOT EXISTS public.supplier_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  supplier_id uuid NOT NULL,
  purchase_order_id uuid NOT NULL,
  amount numeric(18,4) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL,
  paid_at timestamptz NOT NULL DEFAULT now(),
  reference text,
  notes text,
  idempotency_key uuid NOT NULL,
  reverses_payment_id uuid,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (restaurant_id, supplier_id) REFERENCES public.suppliers(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, purchase_order_id) REFERENCES public.purchase_orders(restaurant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (restaurant_id, reverses_payment_id) REFERENCES public.supplier_payments(restaurant_id, id) ON DELETE RESTRICT,
  UNIQUE (restaurant_id, idempotency_key),
  UNIQUE (restaurant_id, reverses_payment_id),
  UNIQUE (restaurant_id, id)
);



CREATE INDEX IF NOT EXISTS suppliers_restaurant_active_idx ON public.suppliers(restaurant_id, is_active, supplier_name);
CREATE INDEX IF NOT EXISTS supplier_inventory_item_lookup_idx ON public.supplier_inventory_items(restaurant_id, inventory_item_id);
CREATE INDEX IF NOT EXISTS purchase_orders_restaurant_status_date_idx ON public.purchase_orders(restaurant_id, status, order_date DESC);
CREATE INDEX IF NOT EXISTS purchase_order_items_order_idx ON public.purchase_order_items(restaurant_id, purchase_order_id);
CREATE INDEX IF NOT EXISTS purchase_receipts_order_idx ON public.purchase_receipts(restaurant_id, purchase_order_id, received_at DESC);
CREATE INDEX IF NOT EXISTS supplier_payments_supplier_date_idx ON public.supplier_payments(restaurant_id, supplier_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS inventory_cost_history_item_date_idx ON public.inventory_cost_history(restaurant_id, inventory_item_id, created_at DESC);

ALTER TABLE public.inventory_transactions
  ADD COLUMN IF NOT EXISTS purchase_receipt_item_id uuid,
  ADD COLUMN IF NOT EXISTS purchase_receipt_reversal_item_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS inventory_transactions_purchase_receipt_item_unique
  ON public.inventory_transactions(purchase_receipt_item_id)
  WHERE purchase_receipt_item_id IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.inventory_transactions'::regclass AND conname='inventory_transactions_purchase_receipt_item_fk') THEN
    ALTER TABLE public.inventory_transactions ADD CONSTRAINT inventory_transactions_purchase_receipt_item_fk
      FOREIGN KEY (purchase_receipt_item_id) REFERENCES public.purchase_receipt_items(id) ON DELETE RESTRICT;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS inventory_transactions_purchase_receipt_reversal_item_unique
  ON public.inventory_transactions(purchase_receipt_reversal_item_id)
  WHERE purchase_receipt_reversal_item_id IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.inventory_transactions'::regclass AND conname='inventory_transactions_purchase_receipt_reversal_item_fk') THEN
    ALTER TABLE public.inventory_transactions ADD CONSTRAINT inventory_transactions_purchase_receipt_reversal_item_fk
      FOREIGN KEY (purchase_receipt_reversal_item_id) REFERENCES public.purchase_receipt_reversal_items(id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_purchase_tenant_and_role()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_restaurant uuid; v_role text;
BEGIN
  v_restaurant := public.current_restaurant_id();
  v_role := COALESCE(public.current_staff_role(),'');
  IF v_restaurant IS NULL OR v_role NOT IN ('admin','kitchen') THEN
    RAISE EXCEPTION 'Restaurant inventory access is required.';
  END IF;
  IF TG_TABLE_NAME IN ('supplier_payments','purchase_receipt_reversals','purchase_receipt_reversal_items') AND v_role <> 'admin' THEN
    RAISE EXCEPTION 'Only restaurant administrators can manage purchasing finances.';
  END IF;
  IF TG_TABLE_NAME='purchase_orders' AND v_role<>'admin' AND TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Only restaurant administrators can delete purchase orders.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF TG_TABLE_NAME = 'suppliers' AND EXISTS (SELECT 1 FROM public.purchase_orders WHERE supplier_id=OLD.id AND restaurant_id=OLD.restaurant_id) THEN
      RAISE EXCEPTION 'Suppliers with purchase history cannot be deleted; deactivate the supplier instead.';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN NEW.restaurant_id := v_restaurant;
  ELSIF NEW.restaurant_id IS DISTINCT FROM OLD.restaurant_id OR OLD.restaurant_id IS DISTINCT FROM v_restaurant THEN
    RAISE EXCEPTION 'Records cannot be moved between restaurant workspaces.';
  END IF;
  IF TG_TABLE_NAME='purchase_orders' AND v_role<>'admin' THEN
    IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Kitchen staff may only apply receipt-driven status changes to purchase orders.'; END IF;
    IF v_role<>'kitchen' OR OLD.status NOT IN ('Sent','Partially Received') OR NEW.status NOT IN ('Partially Received','Received')
       OR ROW(NEW.id,NEW.restaurant_id,NEW.supplier_id,NEW.purchase_number,NEW.order_date,NEW.expected_delivery_date,NEW.subtotal,NEW.discount_amount,NEW.tax_amount,NEW.additional_charges,NEW.grand_total,NEW.notes,NEW.created_by,NEW.created_at,NEW.sent_at)
          IS DISTINCT FROM ROW(OLD.id,OLD.restaurant_id,OLD.supplier_id,OLD.purchase_number,OLD.order_date,OLD.expected_delivery_date,OLD.subtotal,OLD.discount_amount,OLD.tax_amount,OLD.additional_charges,OLD.grand_total,OLD.notes,OLD.created_by,OLD.created_at,OLD.sent_at)
       OR NOT EXISTS(SELECT 1 FROM public.purchase_receipts r WHERE r.purchase_order_id=OLD.id AND r.restaurant_id=OLD.restaurant_id AND r.status='Posted') THEN
      RAISE EXCEPTION 'Kitchen staff may only apply receipt-driven status changes to purchase orders.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','supplier_inventory_items','purchase_number_counters','purchase_orders','purchase_order_items','purchase_receipts','purchase_receipt_items','purchase_receipt_reversals','purchase_receipt_reversal_items','inventory_cost_history','supplier_payments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_boundary ON public.%I', t);
    EXECUTE format('CREATE POLICY tenant_boundary ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (restaurant_id = (SELECT public.current_restaurant_id())) WITH CHECK (restaurant_id = (SELECT public.current_restaurant_id()))', t);
    EXECUTE format('DROP POLICY IF EXISTS restaurant_staff_read ON public.%I', t);
    IF t IN ('supplier_payments') THEN
      EXECUTE format('CREATE POLICY restaurant_staff_read ON public.%I FOR SELECT TO authenticated USING ((SELECT public.current_staff_role()) = ''admin'')', t);
    ELSE
      EXECUTE format('CREATE POLICY restaurant_staff_read ON public.%I FOR SELECT TO authenticated USING ((SELECT public.current_staff_role()) IN (''admin'',''kitchen''))', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS restaurant_admin_write ON public.%I', t);
    IF t IN ('suppliers','supplier_inventory_items') THEN
      EXECUTE format('CREATE POLICY restaurant_admin_write ON public.%I FOR ALL TO authenticated USING ((SELECT public.current_staff_role()) = ''admin'') WITH CHECK ((SELECT public.current_staff_role()) = ''admin'')', t);
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS enforce_purchase_tenant_and_role_before_write ON public.%I', t);
    EXECUTE format('CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_purchase_tenant_and_role()', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    IF t IN ('suppliers','supplier_inventory_items') THEN
      EXECUTE format('GRANT INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.next_purchase_number(p_restaurant_id uuid, p_order_date date)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_number bigint;
BEGIN
  IF p_restaurant_id IS DISTINCT FROM public.current_restaurant_id()
     OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Administrator access for the selected restaurant is required.'; END IF;
  INSERT INTO public.purchase_number_counters(restaurant_id,purchase_date,last_number)
  VALUES(p_restaurant_id,p_order_date,1)
  ON CONFLICT (restaurant_id,purchase_date) DO UPDATE SET last_number=public.purchase_number_counters.last_number+1
  RETURNING last_number INTO v_number;
  RETURN 'PO-' || to_char(p_order_date,'YYYYMMDD') || '-' || lpad(v_number::text,4,'0');
END $$;

CREATE OR REPLACE FUNCTION public.save_purchase_order(p_purchase_order_id uuid, p_supplier_id uuid, p_order_date date,
  p_expected_delivery_date date, p_discount_amount numeric, p_tax_amount numeric, p_additional_charges numeric,
  p_notes text, p_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_restaurant uuid; v_order uuid; v_number text; v_line jsonb; v_item record; v_subtotal numeric(18,4) := 0; v_line_discount numeric(18,4) := 0; v_line_tax numeric(18,4) := 0; v_discount numeric(18,4); v_tax numeric(18,4); v_charges numeric(18,4); v_ext numeric(18,4); v_this_discount numeric(18,4); v_this_tax numeric(18,4);
BEGIN
  v_restaurant := public.current_restaurant_id();
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR v_restaurant IS NULL THEN RAISE EXCEPTION 'Administrator access for the selected restaurant is required.'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one purchase item.'; END IF;
  IF p_discount_amount < 0 OR p_tax_amount < 0 OR p_additional_charges < 0 THEN RAISE EXCEPTION 'Purchase totals cannot be negative.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id=p_supplier_id AND restaurant_id=v_restaurant AND is_active) THEN RAISE EXCEPTION 'Select an active supplier in this restaurant.'; END IF;
  IF p_purchase_order_id IS NULL THEN
    v_order := gen_random_uuid();
    v_number := public.next_purchase_number(v_restaurant,COALESCE(p_order_date,current_date));
    INSERT INTO public.purchase_orders(id,restaurant_id,supplier_id,purchase_number,order_date,expected_delivery_date,notes,created_by)
    VALUES(v_order,v_restaurant,p_supplier_id,v_number,COALESCE(p_order_date,current_date),p_expected_delivery_date,p_notes,auth.uid());
  ELSE
    v_order := p_purchase_order_id;
    PERFORM 1 FROM public.purchase_orders WHERE id=v_order AND restaurant_id=v_restaurant AND status='Draft' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft purchase order in this restaurant can be edited.'; END IF;
    UPDATE public.purchase_orders SET supplier_id=p_supplier_id,order_date=COALESCE(p_order_date,current_date),expected_delivery_date=p_expected_delivery_date,notes=p_notes,updated_at=now()
    WHERE id=v_order AND restaurant_id=v_restaurant;
    DELETE FROM public.purchase_order_items WHERE purchase_order_id=v_order AND restaurant_id=v_restaurant;
  END IF;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT id,item_name,unit,restaurant_id INTO v_item FROM public.inventory WHERE id=(v_line->>'inventory_item_id')::bigint AND restaurant_id=v_restaurant FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'A purchase line references an inventory item outside this restaurant.'; END IF;
    IF NULLIF(v_line->>'supplier_inventory_item_id','') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.supplier_inventory_items si WHERE si.id=(v_line->>'supplier_inventory_item_id')::uuid
        AND si.restaurant_id=v_restaurant AND si.supplier_id=p_supplier_id AND si.inventory_item_id=v_item.id
    ) THEN RAISE EXCEPTION 'Supplier item does not match the selected supplier and inventory item.'; END IF;
    IF COALESCE((v_line->>'ordered_quantity')::numeric,0) <= 0 OR COALESCE((v_line->>'inventory_units_per_purchase_unit')::numeric,0) <= 0 OR COALESCE((v_line->>'unit_cost')::numeric,-1) < 0 THEN RAISE EXCEPTION 'Purchase quantities, conversions and costs are invalid.'; END IF;
    v_ext := (v_line->>'ordered_quantity')::numeric * (v_line->>'unit_cost')::numeric;
    v_this_discount := COALESCE((v_line->>'discount_amount')::numeric,0);
    v_this_tax := COALESCE((v_line->>'tax_amount')::numeric,0);
    IF v_this_discount < 0 OR v_this_discount > v_ext OR v_this_tax < 0 THEN RAISE EXCEPTION 'Purchase line discount or tax is invalid.'; END IF;
    INSERT INTO public.purchase_order_items(restaurant_id,purchase_order_id,inventory_item_id,supplier_inventory_item_id,item_description,ordered_quantity,purchase_unit,inventory_unit,inventory_units_per_purchase_unit,unit_cost,discount_amount,tax_amount)
    VALUES(v_restaurant,v_order,v_item.id,NULLIF(v_line->>'supplier_inventory_item_id','')::uuid,COALESCE(NULLIF(v_line->>'item_description',''),v_item.item_name),
      (v_line->>'ordered_quantity')::numeric,COALESCE(NULLIF(v_line->>'purchase_unit',''),v_item.unit),v_item.unit,
      (v_line->>'inventory_units_per_purchase_unit')::numeric,(v_line->>'unit_cost')::numeric,v_this_discount,v_this_tax);
    v_subtotal := v_subtotal + v_ext; v_line_discount := v_line_discount + v_this_discount; v_line_tax := v_line_tax + v_this_tax;
  END LOOP;
  v_discount := COALESCE(p_discount_amount,0) + v_line_discount; v_tax := COALESCE(p_tax_amount,0) + v_line_tax; v_charges := COALESCE(p_additional_charges,0);
  IF v_discount > v_subtotal THEN RAISE EXCEPTION 'Discount cannot exceed the purchase subtotal.'; END IF;
  UPDATE public.purchase_orders SET subtotal=v_subtotal,discount_amount=v_discount,tax_amount=v_tax,additional_charges=v_charges,
    grand_total=v_subtotal-v_discount+v_tax+v_charges,updated_at=now() WHERE id=v_order AND restaurant_id=v_restaurant;
  RETURN v_order;
END $$;

CREATE OR REPLACE FUNCTION public.set_purchase_order_status(p_purchase_order_id uuid,p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_order public.purchase_orders;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR public.current_restaurant_id() IS NULL THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=p_purchase_order_id AND restaurant_id=public.current_restaurant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found in this restaurant.'; END IF;
  IF v_order.status NOT IN ('Draft','Sent','Partially Received') THEN RAISE EXCEPTION 'This purchase order can no longer be changed.'; END IF;
  IF p_status='Sent' AND v_order.status='Draft' THEN UPDATE public.purchase_orders SET status='Sent',sent_at=now(),updated_at=now() WHERE id=v_order.id;
  ELSIF p_status='Cancelled' AND v_order.status IN ('Draft','Sent') AND NOT EXISTS(SELECT 1 FROM public.purchase_receipts WHERE purchase_order_id=v_order.id AND restaurant_id=v_order.restaurant_id AND status='Posted') THEN
    UPDATE public.purchase_orders SET status='Cancelled',updated_at=now() WHERE id=v_order.id;
  ELSE RAISE EXCEPTION 'Unsupported purchase order status transition.'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.post_purchase_receipt(p_purchase_order_id uuid,p_idempotency_key uuid,p_received_at timestamptz,
  p_invoice_number text,p_invoice_date date,p_invoice_total numeric,p_notes text,p_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_restaurant uuid; v_role text; v_order public.purchase_orders; v_receipt uuid; v_number text; v_line jsonb; v_po_item public.purchase_order_items; v_inventory public.inventory; v_delivered numeric; v_accepted numeric; v_rejected numeric; v_cost numeric; v_inventory_qty numeric; v_prev_cost numeric; v_new_cost numeric; v_txn bigint; v_item_id uuid; v_any boolean := false;
  v_base_total numeric := 0; v_invoice_remaining numeric := 0; v_invoice_target numeric(22,8); v_line_base numeric := 0; v_invoice_allocation numeric := 0; v_received_unit_cost numeric := 0; v_accepted_line_count integer := 0; v_allocated_line_count integer := 0;
BEGIN
  v_restaurant:=public.current_restaurant_id(); v_role:=COALESCE(public.current_staff_role(),'');
  IF v_restaurant IS NULL OR v_role NOT IN ('admin','kitchen') THEN RAISE EXCEPTION 'Inventory receiving access is required.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'Receipt idempotency key is required.'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_restaurant::text||':'||p_idempotency_key::text,0));
  SELECT id INTO v_receipt FROM public.purchase_receipts WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_receipt; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Receipt lines must be provided as an array.'; END IF;
  IF jsonb_array_length(p_items)=0 THEN RAISE EXCEPTION 'At least one receipt line is required.'; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=p_purchase_order_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found in this restaurant.'; END IF;
  SELECT id INTO v_receipt FROM public.purchase_receipts WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_receipt; END IF;
  IF v_order.status NOT IN ('Sent','Partially Received') THEN RAISE EXCEPTION 'Only sent or partially received purchase orders can be received.'; END IF;
  IF p_invoice_total IS NOT NULL AND p_invoice_total < 0 THEN RAISE EXCEPTION 'Supplier invoice total cannot be negative.'; END IF;
  IF p_invoice_total IS NOT NULL THEN
    v_invoice_target:=round(p_invoice_total,8);
    IF p_invoice_total>0 AND v_invoice_target=0 THEN RAISE EXCEPTION 'Invoice total is below the supported precision of 0.00000001.'; END IF;
  END IF;
  SELECT COALESCE(sum(COALESCE((x->>'accepted_quantity')::numeric,0) * COALESCE((x->>'landed_unit_cost')::numeric,poi.unit_cost)),0),
         count(*) FILTER (WHERE COALESCE((x->>'accepted_quantity')::numeric,0)>0)
    INTO v_base_total,v_accepted_line_count
    FROM jsonb_array_elements(p_items) AS line(x)
    JOIN public.purchase_order_items poi ON poi.id=(x->>'purchase_order_item_id')::uuid
      AND poi.purchase_order_id=v_order.id AND poi.restaurant_id=v_restaurant;
  IF v_invoice_target>0 AND v_accepted_line_count=0 THEN
    RAISE EXCEPTION 'A payable invoice total must be allocated to at least one accepted receipt line.';
  END IF;
  IF v_invoice_target>0 AND v_base_total<=0 THEN
    RAISE EXCEPTION 'A positive invoice total cannot be allocated because accepted receipt lines have no positive extended cost.';
  END IF;
  v_invoice_remaining:=COALESCE(v_invoice_target,v_base_total);
  v_receipt:=gen_random_uuid();
  v_number:='GR-' || to_char(COALESCE(p_received_at,now()),'YYYYMMDD-HH24MISS') || '-' || upper(substr(replace(v_receipt::text,'-',''),1,6));
  INSERT INTO public.purchase_receipts(id,restaurant_id,purchase_order_id,idempotency_key,receipt_number,received_at,supplier_invoice_number,supplier_invoice_date,supplier_invoice_total,notes,created_by)
  VALUES(v_receipt,v_restaurant,v_order.id,p_idempotency_key,v_number,COALESCE(p_received_at,now()),p_invoice_number,p_invoice_date,v_invoice_target,p_notes,auth.uid());
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_any:=true;
    SELECT * INTO v_po_item FROM public.purchase_order_items WHERE id=(v_line->>'purchase_order_item_id')::uuid AND purchase_order_id=v_order.id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Receipt line does not belong to this purchase order.'; END IF;
    v_delivered:=COALESCE((v_line->>'delivered_quantity')::numeric,0); v_accepted:=COALESCE((v_line->>'accepted_quantity')::numeric,0); v_rejected:=COALESCE((v_line->>'rejected_quantity')::numeric,0);
    v_cost:=COALESCE((v_line->>'landed_unit_cost')::numeric,v_po_item.unit_cost);
    IF v_delivered<=0 OR v_accepted<0 OR v_rejected<0 OR v_accepted+v_rejected<>v_delivered OR v_delivered>v_po_item.ordered_quantity-v_po_item.delivered_quantity OR v_cost<0 THEN
      RAISE EXCEPTION 'Receipt quantities or landed cost are invalid or exceed the outstanding order quantity.';
    END IF;
    SELECT * INTO v_inventory FROM public.inventory WHERE id=v_po_item.inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item no longer exists in this restaurant.'; END IF;
    v_inventory_qty:=v_accepted*v_po_item.inventory_units_per_purchase_unit;
    v_line_base:=round(v_accepted*v_cost,4);
    IF v_accepted>0 THEN
      v_allocated_line_count:=v_allocated_line_count+1;
      IF p_invoice_total IS NULL THEN v_invoice_allocation:=v_line_base;
      ELSIF v_invoice_target=0 THEN v_invoice_allocation:=0;
      ELSIF v_allocated_line_count=v_accepted_line_count THEN v_invoice_allocation:=v_invoice_remaining;
      ELSE v_invoice_allocation:=LEAST(v_invoice_remaining,GREATEST(0,round(v_invoice_target*v_line_base/v_base_total,8)));
      END IF;
      v_invoice_remaining:=v_invoice_remaining-v_invoice_allocation;
    ELSE v_invoice_allocation:=0;
    END IF;
    INSERT INTO public.purchase_receipt_items(restaurant_id,receipt_id,purchase_order_item_id,inventory_item_id,delivered_quantity,accepted_quantity,rejected_quantity,purchase_unit,inventory_units_per_purchase_unit,landed_unit_cost,rejection_reason,receiving_note,line_cost,allocated_invoice_amount)
    VALUES(v_restaurant,v_receipt,v_po_item.id,v_inventory.id,v_delivered,v_accepted,v_rejected,v_po_item.purchase_unit,v_po_item.inventory_units_per_purchase_unit,v_cost,
      NULLIF(v_line->>'rejection_reason',''),NULLIF(v_line->>'receiving_note',''),v_line_base,v_invoice_allocation) RETURNING id INTO v_item_id;
    UPDATE public.supplier_inventory_items SET last_purchase_unit_cost=v_cost,updated_at=now()
      WHERE restaurant_id=v_restaurant AND supplier_id=v_order.supplier_id AND inventory_item_id=v_inventory.id;
    UPDATE public.purchase_order_items SET delivered_quantity=delivered_quantity+v_delivered,accepted_quantity=accepted_quantity+v_accepted,rejected_quantity=rejected_quantity+v_rejected WHERE id=v_po_item.id;
    IF v_inventory_qty>0 THEN
      IF v_inventory.quantity < 0 THEN RAISE EXCEPTION 'Cannot apply weighted-average costing while existing stock for % is negative.',v_inventory.item_name; END IF;
      v_prev_cost:=COALESCE(v_inventory.cost_per_unit,0);
      v_received_unit_cost:=round(v_invoice_allocation/v_inventory_qty,4);
      IF v_inventory.quantity=0 AND v_received_unit_cost>0 THEN
        v_new_cost:=v_received_unit_cost;
      ELSIF v_inventory.quantity>0 AND v_prev_cost>0 THEN
        v_new_cost:=round((v_inventory.quantity*v_prev_cost+v_inventory_qty*v_received_unit_cost)/(v_inventory.quantity+v_inventory_qty),4);
      ELSE
        -- Historical cost is unknown; preserve that uncertainty instead of inventing a weighted average.
        v_new_cost:=v_prev_cost;
      END IF;
      UPDATE public.inventory SET quantity=quantity+v_inventory_qty,cost_per_unit=v_new_cost,updated_at=now() WHERE id=v_inventory.id AND restaurant_id=v_restaurant;
      INSERT INTO public.inventory_cost_history(restaurant_id,inventory_item_id,receipt_item_id,previous_unit_cost,received_unit_cost,weighted_average_unit_cost,cost_basis_complete,received_inventory_quantity)
       VALUES(v_restaurant,v_inventory.id,v_item_id,v_prev_cost,v_received_unit_cost,
         CASE WHEN (v_inventory.quantity=0 AND v_received_unit_cost>0) OR (v_inventory.quantity>0 AND v_prev_cost>0) THEN v_new_cost ELSE NULL END,
         (v_inventory.quantity=0 AND v_received_unit_cost>0) OR (v_inventory.quantity>0 AND v_prev_cost>0),v_inventory_qty);
      INSERT INTO public.inventory_transactions(inventory_item_id,transaction_type,quantity_change,quantity_before,quantity_after,unit_cost,reason,purchase_receipt_item_id)
      VALUES(v_inventory.id,'stock_in',v_inventory_qty,v_inventory.quantity,v_inventory.quantity+v_inventory_qty,v_received_unit_cost,'Purchase receipt '||v_number,v_item_id)
      RETURNING id INTO v_txn;
    END IF;
  END LOOP;
  IF NOT v_any THEN RAISE EXCEPTION 'Receipt contains no lines.'; END IF;
  IF v_invoice_target IS NOT NULL AND v_invoice_remaining<>0 THEN RAISE EXCEPTION 'Invoice allocation did not reconcile exactly; receipt was not posted.'; END IF;
  UPDATE public.purchase_orders SET status=CASE WHEN EXISTS(SELECT 1 FROM public.purchase_order_items WHERE purchase_order_id=v_order.id AND delivered_quantity<ordered_quantity) THEN 'Partially Received' ELSE 'Received' END,updated_at=now() WHERE id=v_order.id;
  RETURN v_receipt;
END $$;

CREATE OR REPLACE FUNCTION public.reverse_purchase_receipt(p_receipt_id uuid,p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_restaurant uuid; v_receipt public.purchase_receipts; v_order public.purchase_orders; v_reversal uuid; v_number text; v_line record; v_inventory public.inventory; v_source public.inventory_transactions; v_after numeric; v_reversal_item uuid; v_qty numeric; v_cost_after numeric;
  v_cost_history public.inventory_cost_history; v_later record; v_expected_quantity numeric; v_expected_cost numeric; v_without_quantity numeric; v_without_cost numeric; v_expected_next_cost numeric; v_without_next_cost numeric;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF v_restaurant IS NULL OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Administrator access is required to reverse a receipt.'; END IF;
  IF NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'A reason is required to reverse a receipt.'; END IF;
  SELECT * INTO v_receipt FROM public.purchase_receipts WHERE id=p_receipt_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND OR v_receipt.status<>'Posted' THEN RAISE EXCEPTION 'Only an active posted receipt in this restaurant can be reversed.'; END IF;
  IF EXISTS(SELECT 1 FROM public.purchase_receipt_reversals WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant) THEN RAISE EXCEPTION 'This receipt has already been reversed.'; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=v_receipt.purchase_order_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The receipt purchase order was not found in this restaurant.'; END IF;
  IF EXISTS(SELECT 1 FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant AND accepted_quantity>0 GROUP BY inventory_item_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'This receipt has multiple accepted lines for the same inventory item; its cost ledger cannot be safely replayed as a single receipt. Request an administrator accounting review.';
  END IF;
  PERFORM 1 FROM public.inventory i JOIN (SELECT DISTINCT inventory_item_id FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant) x ON x.inventory_item_id=i.id
    WHERE i.restaurant_id=v_restaurant ORDER BY i.id FOR UPDATE OF i;
  v_reversal:=gen_random_uuid();
  v_number:='GR-REV-'||to_char(now(),'YYYYMMDD-HH24MISS')||'-'||upper(substr(replace(v_reversal::text,'-',''),1,6));
  INSERT INTO public.purchase_receipt_reversals(id,restaurant_id,receipt_id,reversal_number,reason,reversed_by)
    VALUES(v_reversal,v_restaurant,v_receipt.id,v_number,left(btrim(p_reason),500),auth.uid());
  FOR v_line IN SELECT * FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant ORDER BY inventory_item_id,id LOOP
    v_qty:=v_line.accepted_quantity*v_line.inventory_units_per_purchase_unit;
    UPDATE public.purchase_order_items SET delivered_quantity=delivered_quantity-v_line.delivered_quantity,
      accepted_quantity=accepted_quantity-v_line.accepted_quantity,rejected_quantity=rejected_quantity-v_line.rejected_quantity
      WHERE id=v_line.purchase_order_item_id AND restaurant_id=v_restaurant
        AND delivered_quantity>=v_line.delivered_quantity AND accepted_quantity>=v_line.accepted_quantity AND rejected_quantity>=v_line.rejected_quantity;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order receipt totals are inconsistent; reversal is blocked.'; END IF;
    IF v_qty=0 THEN
      INSERT INTO public.purchase_receipt_reversal_items(restaurant_id,reversal_id,receipt_item_id,inventory_item_id,reversed_inventory_quantity,reversed_invoice_amount)
        VALUES(v_restaurant,v_reversal,v_line.id,v_line.inventory_item_id,0,v_line.allocated_invoice_amount);
      CONTINUE;
    END IF;
    SELECT * INTO v_inventory FROM public.inventory WHERE id=v_line.inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item % is no longer in the receipt restaurant.',v_line.inventory_item_id; END IF;
    SELECT * INTO v_source FROM public.inventory_transactions WHERE purchase_receipt_item_id=v_line.id AND inventory_item_id=v_line.inventory_item_id AND restaurant_id=v_restaurant AND transaction_type='stock_in' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'The original stock receipt transaction is missing; reversal is blocked.'; END IF;
    SELECT * INTO v_cost_history FROM public.inventory_cost_history WHERE receipt_item_id=v_line.id AND inventory_item_id=v_line.inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND OR v_source.quantity_change IS DISTINCT FROM v_qty OR v_source.quantity_before IS NULL OR v_source.quantity_after IS DISTINCT FROM v_source.quantity_before+v_qty THEN
      RAISE EXCEPTION 'The original stock receipt transaction or cost history is inconsistent; reversal is blocked.';
    END IF;
    IF NOT FOUND OR NOT v_cost_history.cost_basis_complete OR v_cost_history.received_inventory_quantity IS DISTINCT FROM v_qty
       OR v_source.unit_cost IS DISTINCT FROM v_cost_history.received_unit_cost THEN
      RAISE EXCEPTION 'The receipt cost history is missing or incomplete for %; its remaining weighted-average cost cannot be established safely, so reversal is blocked.',v_inventory.item_name;
    END IF;
    v_expected_quantity:=v_source.quantity_before;
    v_expected_cost:=v_cost_history.previous_unit_cost;
    v_without_quantity:=v_source.quantity_before;
    v_without_cost:=v_cost_history.previous_unit_cost;
    IF v_expected_quantity=0 THEN
      v_expected_next_cost:=v_cost_history.received_unit_cost;
    ELSIF v_expected_cost>0 THEN
      v_expected_next_cost:=round((v_expected_quantity*v_expected_cost+v_qty*v_cost_history.received_unit_cost)/(v_expected_quantity+v_qty),4);
    ELSE
      RAISE EXCEPTION 'The receipt starts from stock with an unknown cost basis for %; reversal is blocked.',v_inventory.item_name;
    END IF;
    v_expected_quantity:=v_expected_quantity+v_qty;
    IF v_cost_history.weighted_average_unit_cost IS DISTINCT FROM v_expected_next_cost THEN
      RAISE EXCEPTION 'The receipt weighted-average cost history is inconsistent for %; reversal is blocked.',v_inventory.item_name;
    END IF;
    FOR v_later IN
      SELECT t.id,t.transaction_type,t.quantity_change,t.quantity_before,t.quantity_after,t.unit_cost,t.purchase_receipt_item_id,t.purchase_receipt_reversal_item_id,
             ri.receipt_id,pr.status AS receipt_status,ch.previous_unit_cost,ch.received_unit_cost,ch.weighted_average_unit_cost,ch.cost_basis_complete,ch.received_inventory_quantity
      FROM public.inventory_transactions t
      LEFT JOIN public.purchase_receipt_items ri ON ri.id=t.purchase_receipt_item_id AND ri.restaurant_id=v_restaurant
      LEFT JOIN public.purchase_receipts pr ON pr.id=ri.receipt_id AND pr.restaurant_id=ri.restaurant_id
      LEFT JOIN public.inventory_cost_history ch ON ch.receipt_item_id=ri.id AND ch.restaurant_id=ri.restaurant_id
      WHERE t.inventory_item_id=v_line.inventory_item_id AND t.restaurant_id=v_restaurant AND t.id>v_source.id
      ORDER BY t.id
    LOOP
      IF v_later.transaction_type IS DISTINCT FROM 'stock_in' OR v_later.purchase_receipt_item_id IS NULL
         OR v_later.purchase_receipt_reversal_item_id IS NOT NULL OR v_later.receipt_status IS DISTINCT FROM 'Posted'
         OR NOT COALESCE(v_later.cost_basis_complete,false) OR v_later.received_inventory_quantity IS NULL
         OR v_later.quantity_change IS DISTINCT FROM v_later.received_inventory_quantity
         OR v_later.unit_cost IS DISTINCT FROM v_later.received_unit_cost
         OR v_later.quantity_before IS DISTINCT FROM v_expected_quantity
         OR v_later.quantity_after IS DISTINCT FROM v_expected_quantity+v_later.received_inventory_quantity
         OR v_later.previous_unit_cost IS DISTINCT FROM v_expected_cost THEN
        RAISE EXCEPTION 'A later stock movement or incomplete receipt cost history prevents a safe weighted-average replay for %; reverse is blocked.',v_inventory.item_name;
      END IF;
      IF v_expected_quantity=0 THEN
        v_expected_next_cost:=v_later.received_unit_cost;
      ELSIF v_expected_cost>0 THEN
        v_expected_next_cost:=round((v_expected_quantity*v_expected_cost+v_later.received_inventory_quantity*v_later.received_unit_cost)/(v_expected_quantity+v_later.received_inventory_quantity),4);
      ELSE
        RAISE EXCEPTION 'The later receipt cost cannot be replayed from an unknown cost basis for %; reversal is blocked.',v_inventory.item_name;
      END IF;
      IF v_later.weighted_average_unit_cost IS DISTINCT FROM v_expected_next_cost THEN
        RAISE EXCEPTION 'A later receipt weighted-average cost does not match the ledger for %; reversal is blocked.',v_inventory.item_name;
      END IF;
      IF v_without_quantity=0 THEN
        v_without_next_cost:=v_later.received_unit_cost;
      ELSIF v_without_cost>0 THEN
        v_without_next_cost:=round((v_without_quantity*v_without_cost+v_later.received_inventory_quantity*v_later.received_unit_cost)/(v_without_quantity+v_later.received_inventory_quantity),4);
      ELSE
        RAISE EXCEPTION 'Removing this receipt leaves later stock with no verifiable opening cost basis for %; reversal is blocked.',v_inventory.item_name;
      END IF;
      v_expected_quantity:=v_expected_quantity+v_later.received_inventory_quantity;
      v_expected_cost:=v_expected_next_cost;
      v_without_quantity:=v_without_quantity+v_later.received_inventory_quantity;
      v_without_cost:=v_without_next_cost;
    END LOOP;
    IF v_expected_quantity IS DISTINCT FROM v_inventory.quantity OR v_expected_cost IS DISTINCT FROM v_inventory.cost_per_unit THEN
      RAISE EXCEPTION 'The current quantity or weighted-average cost for % does not reconcile with its receipt ledger; reversal is blocked.',v_inventory.item_name;
    END IF;
    v_after:=v_without_quantity;
    IF v_after<0 OR v_after IS DISTINCT FROM v_inventory.quantity-v_qty THEN
      RAISE EXCEPTION 'Replaying receipt costs would produce an invalid remaining quantity for %; reversal is blocked.',v_inventory.item_name;
    END IF;
    v_cost_after:=CASE WHEN v_after=0 THEN 0 ELSE v_without_cost END;
    INSERT INTO public.purchase_receipt_reversal_items(restaurant_id,reversal_id,receipt_item_id,inventory_item_id,reversed_inventory_quantity,reversed_invoice_amount,inventory_cost_before,inventory_cost_after)
      VALUES(v_restaurant,v_reversal,v_line.id,v_line.inventory_item_id,v_qty,v_line.allocated_invoice_amount,v_inventory.cost_per_unit,v_cost_after) RETURNING id INTO v_reversal_item;
    UPDATE public.inventory SET quantity=v_after,cost_per_unit=v_cost_after,updated_at=now() WHERE id=v_inventory.id AND restaurant_id=v_restaurant;
    INSERT INTO public.inventory_transactions(inventory_item_id,transaction_type,quantity_change,quantity_before,quantity_after,unit_cost,reason,purchase_receipt_reversal_item_id)
      VALUES(v_inventory.id,'stock_out',-v_qty,v_inventory.quantity,v_after,v_inventory.cost_per_unit,'Receipt reversal '||v_number||': '||left(btrim(p_reason),350),v_reversal_item);
  END LOOP;
  UPDATE public.purchase_receipts SET status='Reversed' WHERE id=v_receipt.id AND restaurant_id=v_restaurant AND status='Posted';
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt status changed during reversal; transaction was cancelled.'; END IF;
  UPDATE public.purchase_orders po SET status=CASE
    WHEN NOT EXISTS(SELECT 1 FROM public.purchase_order_items i WHERE i.purchase_order_id=po.id AND i.restaurant_id=v_restaurant AND i.delivered_quantity<i.ordered_quantity) THEN 'Received'
    WHEN EXISTS(SELECT 1 FROM public.purchase_order_items i WHERE i.purchase_order_id=po.id AND i.restaurant_id=v_restaurant AND i.delivered_quantity>0) THEN 'Partially Received'
    ELSE 'Sent' END,updated_at=now()
    WHERE po.id=v_order.id AND po.restaurant_id=v_restaurant;
  UPDATE public.supplier_inventory_items si SET last_purchase_unit_cost=(
    SELECT ri.landed_unit_cost FROM public.purchase_receipt_items ri JOIN public.purchase_receipts pr ON pr.id=ri.receipt_id AND pr.restaurant_id=ri.restaurant_id
    WHERE pr.status='Posted' AND pr.restaurant_id=v_restaurant AND ri.inventory_item_id=si.inventory_item_id AND si.supplier_id=v_order.supplier_id AND EXISTS (SELECT 1 FROM public.purchase_orders po2 WHERE po2.id=pr.purchase_order_id AND po2.restaurant_id=v_restaurant AND po2.supplier_id=v_order.supplier_id)
    ORDER BY pr.received_at DESC,ri.created_at DESC LIMIT 1),updated_at=now()
    WHERE si.restaurant_id=v_restaurant AND si.supplier_id=v_order.supplier_id
      AND si.inventory_item_id IN (SELECT inventory_item_id FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant);
  RETURN v_reversal;
END $$;

CREATE OR REPLACE FUNCTION public.record_inventory_wastage(p_inventory_item_id bigint,p_quantity numeric,p_reason text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_restaurant uuid; v_item public.inventory; v_after numeric; v_tx bigint;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF v_restaurant IS NULL OR COALESCE(public.current_staff_role(),'') NOT IN ('admin','kitchen') THEN RAISE EXCEPTION 'Inventory staff access is required to record wastage.'; END IF;
  IF p_quantity<=0 OR NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Wastage quantity and reason are required.'; END IF;
  SELECT * INTO v_item FROM public.inventory WHERE id=p_inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item was not found in this restaurant.'; END IF;
  IF v_item.quantity<p_quantity THEN RAISE EXCEPTION 'Wastage quantity exceeds available stock.'; END IF;
  v_after:=v_item.quantity-p_quantity;
  UPDATE public.inventory SET quantity=v_after,updated_at=now() WHERE id=v_item.id AND restaurant_id=v_restaurant;
  INSERT INTO public.inventory_transactions(inventory_item_id,transaction_type,quantity_change,quantity_before,quantity_after,unit_cost,reason)
  VALUES(v_item.id,'stock_out',-p_quantity,v_item.quantity,v_after,v_item.cost_per_unit,'WASTAGE: '||left(btrim(p_reason),450)) RETURNING id INTO v_tx;
  RETURN v_tx;
END $$;

CREATE OR REPLACE FUNCTION public.record_supplier_payment(p_supplier_id uuid,p_purchase_order_id uuid,p_amount numeric,p_method text,p_paid_at timestamptz,p_reference text,p_notes text,p_idempotency_key uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_restaurant uuid; v_order public.purchase_orders; v_payment uuid; v_payable numeric; v_paid numeric;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR v_restaurant IS NULL THEN RAISE EXCEPTION 'Administrator access is required to record supplier payments.'; END IF;
  IF p_amount<=0 OR NULLIF(btrim(p_method),'') IS NULL OR p_idempotency_key IS NULL THEN RAISE EXCEPTION 'Payment amount, method and idempotency key are required.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_restaurant::text || ':' || p_idempotency_key::text, 0));
  SELECT id INTO v_payment FROM public.supplier_payments WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_payment; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=p_purchase_order_id AND supplier_id=p_supplier_id AND restaurant_id=v_restaurant AND status IN ('Partially Received','Received') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select a received purchase for this supplier.'; END IF;
  SELECT id INTO v_payment FROM public.supplier_payments WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_payment; END IF;
  SELECT COALESCE(sum(ri_sum.allocated_total),0) INTO v_payable
  FROM public.purchase_receipts r
  LEFT JOIN LATERAL (SELECT COALESCE(sum(allocated_invoice_amount),0) allocated_total FROM public.purchase_receipt_items ri WHERE ri.receipt_id=r.id AND ri.restaurant_id=v_restaurant) ri_sum ON true
  WHERE r.purchase_order_id=v_order.id AND r.restaurant_id=v_restaurant AND r.status='Posted';
  SELECT COALESCE(sum(amount),0) INTO v_paid FROM public.supplier_payments WHERE purchase_order_id=v_order.id AND restaurant_id=v_restaurant AND reverses_payment_id IS NULL;
  SELECT v_paid-COALESCE(sum(amount),0) INTO v_paid FROM public.supplier_payments WHERE restaurant_id=v_restaurant AND reverses_payment_id IN (SELECT id FROM public.supplier_payments WHERE purchase_order_id=v_order.id AND restaurant_id=v_restaurant);
  IF p_amount > v_payable-v_paid THEN RAISE EXCEPTION 'Payment exceeds the outstanding balance for this purchase.'; END IF;
  INSERT INTO public.supplier_payments(restaurant_id,supplier_id,purchase_order_id,amount,payment_method,paid_at,reference,notes,idempotency_key,created_by)
  VALUES(v_restaurant,p_supplier_id,p_purchase_order_id,p_amount,p_method,COALESCE(p_paid_at,now()),p_reference,p_notes,p_idempotency_key,auth.uid()) RETURNING id INTO v_payment;
  RETURN v_payment;
END $$;

CREATE OR REPLACE FUNCTION public.reverse_supplier_payment(p_payment_id uuid,p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_payment public.supplier_payments; v_new uuid;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR public.current_restaurant_id() IS NULL THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  IF NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'A reason is required to reverse a supplier payment.'; END IF;
  SELECT * INTO v_payment FROM public.supplier_payments WHERE id=p_payment_id AND restaurant_id=public.current_restaurant_id() AND reverses_payment_id IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.supplier_payments WHERE reverses_payment_id=p_payment_id AND restaurant_id=v_payment.restaurant_id) THEN RAISE EXCEPTION 'Payment is missing or already reversed.'; END IF;
  INSERT INTO public.supplier_payments(restaurant_id,supplier_id,purchase_order_id,amount,payment_method,paid_at,reference,notes,idempotency_key,reverses_payment_id,created_by)
  VALUES(v_payment.restaurant_id,v_payment.supplier_id,v_payment.purchase_order_id,v_payment.amount,v_payment.payment_method,now(),v_payment.reference,'Reversal: '||left(btrim(p_reason),500),gen_random_uuid(),v_payment.id,auth.uid()) RETURNING id INTO v_new;
  RETURN v_new;
END $$;

CREATE OR REPLACE FUNCTION public.restaurant_recipe_costing_report()
RETURNS TABLE(menu_item_id bigint,menu_item_name text,variant_size text,selling_price numeric,recipe_cost numeric,ingredient_count bigint,cost_complete boolean,gross_profit numeric,gross_profit_margin numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_restaurant uuid;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF v_restaurant IS NULL OR COALESCE(public.current_staff_role(),'') NOT IN ('admin','kitchen') THEN RAISE EXCEPTION 'Recipe costing access is required.'; END IF;
  RETURN QUERY
  WITH variants AS (
    SELECT m.id,m.name,'Standard'::text variant,COALESCE(m.price,0)::numeric price
      FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND COALESCE(m.price_medium,0)=0 AND COALESCE(m.price_large,0)=0 AND COALESCE(m.price_xl,0)=0
    UNION ALL SELECT m.id,m.name,'Small',COALESCE(m.price,0)::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND (COALESCE(m.price_medium,0)>0 OR COALESCE(m.price_large,0)>0 OR COALESCE(m.price_xl,0)>0) AND COALESCE(m.price,0)>0
    UNION ALL SELECT m.id,m.name,'Medium',m.price_medium::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND m.price_medium>0
    UNION ALL SELECT m.id,m.name,'Large',m.price_large::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND m.price_large>0
    UNION ALL SELECT m.id,m.name,'XL',m.price_xl::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND m.price_xl>0
  ), costs AS (
    SELECT v.id,v.name,v.variant,v.price,count(r.id)::bigint ingredients,
      COALESCE(sum(r.quantity*i.cost_per_unit),0)::numeric(18,4) cost,
      COALESCE(bool_and(i.id IS NOT NULL AND i.cost_per_unit>0),false) reliable
    FROM variants v LEFT JOIN public.recipe_items r ON r.menu_item_id=v.id AND r.restaurant_id=v_restaurant AND r.variant_size=CASE WHEN v.variant='Standard' THEN '' ELSE v.variant END
    LEFT JOIN public.inventory i ON i.id=r.inventory_item_id AND i.restaurant_id=v_restaurant
    GROUP BY v.id,v.name,v.variant,v.price
  )
  SELECT c.id,c.name,c.variant,c.price,c.cost,c.ingredients,(c.ingredients>0 AND c.reliable),
    CASE WHEN c.ingredients>0 AND c.reliable THEN round(c.price-c.cost,4) ELSE NULL END,
    CASE WHEN c.ingredients>0 AND c.reliable AND c.price>0 THEN round((c.price-c.cost)/c.price*100,2) ELSE NULL END
  FROM costs c ORDER BY c.name,c.variant;
END $$;

CREATE OR REPLACE FUNCTION public.supplier_account_summary()
RETURNS TABLE(supplier_id uuid,supplier_name text,total_purchases numeric,total_paid numeric,outstanding_balance numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id,s.supplier_name,
    COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)::numeric,
    COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.supplier_id=s.id AND p.restaurant_id=s.restaurant_id),0)::numeric,
    (COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)
      - COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.supplier_id=s.id AND p.restaurant_id=s.restaurant_id),0))::numeric
  FROM public.suppliers s
  LEFT JOIN public.purchase_orders po ON po.supplier_id=s.id AND po.restaurant_id=s.restaurant_id
  LEFT JOIN public.purchase_receipts r ON r.purchase_order_id=po.id AND r.restaurant_id=po.restaurant_id AND r.status='Posted'
  LEFT JOIN LATERAL (SELECT COALESCE(sum(allocated_invoice_amount),0)::numeric invoice_total FROM public.purchase_receipt_items x WHERE x.receipt_id=r.id AND x.restaurant_id=r.restaurant_id) ri ON true
  WHERE s.restaurant_id=public.current_restaurant_id() AND public.current_staff_role()='admin'
  GROUP BY s.id,s.supplier_name,s.restaurant_id
$$;

CREATE OR REPLACE FUNCTION public.supplier_purchase_report(p_from date DEFAULT NULL,p_to date DEFAULT NULL)
RETURNS TABLE(purchase_order_id uuid,purchase_number text,supplier_id uuid,supplier_name text,order_date date,status text,received_amount numeric,paid_amount numeric,outstanding_amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT po.id,po.purchase_number,po.supplier_id,s.supplier_name,po.order_date,po.status,
    COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)::numeric,
    COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.purchase_order_id=po.id AND p.restaurant_id=po.restaurant_id),0)::numeric,
    (COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)-COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.purchase_order_id=po.id AND p.restaurant_id=po.restaurant_id),0))::numeric
  FROM public.purchase_orders po JOIN public.suppliers s ON s.id=po.supplier_id AND s.restaurant_id=po.restaurant_id
  LEFT JOIN public.purchase_receipts r ON r.purchase_order_id=po.id AND r.restaurant_id=po.restaurant_id AND r.status='Posted'
  LEFT JOIN LATERAL (SELECT COALESCE(sum(allocated_invoice_amount),0)::numeric invoice_total FROM public.purchase_receipt_items x WHERE x.receipt_id=r.id AND x.restaurant_id=r.restaurant_id) ri ON true
  WHERE po.restaurant_id=public.current_restaurant_id() AND public.current_staff_role()='admin'
    AND (p_from IS NULL OR po.order_date>=p_from) AND (p_to IS NULL OR po.order_date<=p_to)
  GROUP BY po.id,s.supplier_name ORDER BY po.order_date DESC,po.purchase_number DESC
$$;

DROP FUNCTION IF EXISTS public.supplier_cost_history_report(date,date);
CREATE OR REPLACE FUNCTION public.supplier_cost_history_report(p_from date DEFAULT NULL,p_to date DEFAULT NULL)
RETURNS TABLE(inventory_item_id bigint,item_name text,unit text,supplier_name text,receipt_number text,supplier_invoice_number text,received_at timestamptz,received_quantity numeric,allocated_invoice_amount numeric,unit_cost numeric,previous_average numeric,new_average numeric,rejected_quantity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.id,i.item_name,i.unit,s.supplier_name,pr.receipt_number,pr.supplier_invoice_number,pr.received_at,
    ri.accepted_quantity*ri.inventory_units_per_purchase_unit,ri.allocated_invoice_amount,
    CASE WHEN ri.accepted_quantity>0 THEN ri.allocated_invoice_amount/(ri.accepted_quantity*ri.inventory_units_per_purchase_unit) ELSE 0 END,
    ch.previous_unit_cost,ch.weighted_average_unit_cost,ri.rejected_quantity
  FROM public.purchase_receipt_items ri JOIN public.purchase_receipts pr ON pr.id=ri.receipt_id AND pr.restaurant_id=ri.restaurant_id
  JOIN public.purchase_orders po ON po.id=pr.purchase_order_id AND po.restaurant_id=pr.restaurant_id
  JOIN public.suppliers s ON s.id=po.supplier_id AND s.restaurant_id=po.restaurant_id
  JOIN public.inventory i ON i.id=ri.inventory_item_id AND i.restaurant_id=ri.restaurant_id
  LEFT JOIN public.inventory_cost_history ch ON ch.receipt_item_id=ri.id AND ch.restaurant_id=ri.restaurant_id
  WHERE ri.restaurant_id=public.current_restaurant_id() AND COALESCE(public.current_staff_role(),'') IN ('admin','kitchen')
    AND pr.status='Posted'
    AND (p_from IS NULL OR pr.received_at::date>=p_from) AND (p_to IS NULL OR pr.received_at::date<=p_to)
  ORDER BY pr.received_at DESC
$$;

CREATE OR REPLACE FUNCTION public.prevent_posted_purchase_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME='supplier_payments' AND TG_OP IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Supplier payments are immutable; post a reversal instead.';
  END IF;
  IF TG_TABLE_NAME='purchase_receipts' AND TG_OP IN ('UPDATE','DELETE') THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Posted receiving records are immutable.'; END IF;
    IF OLD.status='Posted' AND NEW.status='Reversed'
      AND ROW(NEW.id,NEW.restaurant_id,NEW.purchase_order_id,NEW.idempotency_key,NEW.receipt_number,NEW.received_at,NEW.supplier_invoice_number,NEW.supplier_invoice_date,NEW.supplier_invoice_total,NEW.notes,NEW.created_by,NEW.created_at)
        IS NOT DISTINCT FROM ROW(OLD.id,OLD.restaurant_id,OLD.purchase_order_id,OLD.idempotency_key,OLD.receipt_number,OLD.received_at,OLD.supplier_invoice_number,OLD.supplier_invoice_date,OLD.supplier_invoice_total,OLD.notes,OLD.created_by,OLD.created_at)
      AND EXISTS(SELECT 1 FROM public.purchase_receipt_reversals rr WHERE rr.receipt_id=OLD.id AND rr.restaurant_id=OLD.restaurant_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Posted receiving records are immutable except for an audited reversal.';
  END IF;
  IF TG_TABLE_NAME='purchase_receipt_items' AND TG_OP IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Posted receiving lines are immutable.';
  END IF;
  IF TG_TABLE_NAME IN ('purchase_receipt_reversals','purchase_receipt_reversal_items') AND TG_OP IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Receipt reversal records are immutable.';
  END IF;
  IF TG_TABLE_NAME='purchase_order_items' AND TG_OP IN ('UPDATE','DELETE') AND EXISTS(SELECT 1 FROM public.purchase_receipts r WHERE r.purchase_order_id=OLD.purchase_order_id AND r.restaurant_id=OLD.restaurant_id AND r.status='Posted') THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Purchase lines cannot be deleted after receiving begins.'; END IF;
    IF ROW(NEW.inventory_item_id,NEW.supplier_inventory_item_id,NEW.item_description,NEW.ordered_quantity,NEW.purchase_unit,NEW.inventory_unit,NEW.inventory_units_per_purchase_unit,NEW.unit_cost,NEW.discount_amount,NEW.tax_amount)
      IS DISTINCT FROM ROW(OLD.inventory_item_id,OLD.supplier_inventory_item_id,OLD.item_description,OLD.ordered_quantity,OLD.purchase_unit,OLD.inventory_unit,OLD.inventory_units_per_purchase_unit,OLD.unit_cost,OLD.discount_amount,OLD.tax_amount) THEN
      RAISE EXCEPTION 'Purchase line details cannot change after receiving begins.';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER protect_supplier_payments BEFORE UPDATE OR DELETE ON public.supplier_payments FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_purchase_mutation();
CREATE TRIGGER protect_purchase_receipts BEFORE UPDATE OR DELETE ON public.purchase_receipts FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_purchase_mutation();
CREATE TRIGGER protect_purchase_receipt_items BEFORE UPDATE OR DELETE ON public.purchase_receipt_items FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_purchase_mutation();
CREATE TRIGGER protect_received_purchase_items BEFORE UPDATE OR DELETE ON public.purchase_order_items FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_purchase_mutation();
CREATE TRIGGER protect_purchase_receipt_reversals BEFORE UPDATE OR DELETE ON public.purchase_receipt_reversals FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_purchase_mutation();
CREATE TRIGGER protect_purchase_receipt_reversal_items BEFORE UPDATE OR DELETE ON public.purchase_receipt_reversal_items FOR EACH ROW EXECUTE FUNCTION public.prevent_posted_purchase_mutation();

REVOKE ALL ON FUNCTION public.enforce_purchase_tenant_and_role() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.prevent_posted_purchase_mutation() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.next_purchase_number(uuid,date) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.save_purchase_order(uuid,uuid,date,date,numeric,numeric,numeric,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.set_purchase_order_status(uuid,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.post_purchase_receipt(uuid,uuid,timestamptz,text,date,numeric,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.reverse_purchase_receipt(uuid,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.record_supplier_payment(uuid,uuid,numeric,text,timestamptz,text,text,uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.reverse_supplier_payment(uuid,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.record_inventory_wastage(bigint,numeric,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.restaurant_recipe_costing_report() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.supplier_account_summary() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.supplier_purchase_report(date,date) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.supplier_cost_history_report(date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.next_purchase_number(uuid,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_purchase_order(uuid,uuid,date,date,numeric,numeric,numeric,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_purchase_order_status(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_purchase_receipt(uuid,uuid,timestamptz,text,date,numeric,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_purchase_receipt(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_supplier_payment(uuid,uuid,numeric,text,timestamptz,text,text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_supplier_payment(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_inventory_wastage(bigint,numeric,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.restaurant_recipe_costing_report() TO authenticated;
GRANT EXECUTE ON FUNCTION public.supplier_account_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.supplier_purchase_report(date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.supplier_cost_history_report(date,date) TO authenticated;

COMMENT ON TABLE public.inventory_cost_history IS 'Additive receipt-based weighted-average cost history. Existing inventory costs and stock are not backfilled.';
COMMENT ON TABLE public.purchase_receipts IS 'Posted deliveries; accepted quantities change stock, rejected quantities never do.';
COMMENT ON FUNCTION public.post_purchase_receipt(uuid,uuid,timestamptz,text,date,numeric,text,jsonb) IS 'Idempotent, atomic purchase receiving. Weighted average uses old on-hand value plus accepted received inventory at landed cost; zero historical costs are not invented.';
COMMENT ON FUNCTION public.reverse_purchase_receipt(uuid,text) IS 'Audited receipt reversal. Replays only complete later posted receipt cost records; blocks if later stock movements or incomplete history prevent a safe weighted-average recalculation.';
