-- The Shop never sells laundry care. Cleaning clothes is our business, so detergent, pods, softener, dryer sheets, scent boosters, and stain
-- removers are refused: by the importer, and by the tables themselves, so no other way in can put one on sale. Dish soap and dishwasher
-- packs are fine. Anything already on sale comes off. Past orders aren't touched.

/* The same rule as isLaundryCare in packages/shared and in scripts/same-day-upload-assets.mjs. Change all three. */
create or replace function private.laundry_care(p_name text, p_detail text, p_category text)
returns boolean language plpgsql immutable set search_path = public
as $$
declare
  n text := lower(concat_ws(' ', p_name, p_detail));
  c text := lower(coalesce(p_category, ''));
  v_dishes boolean := n ~ 'dish' or (c ~ 'dish' and c !~ 'laundry');
begin
  -- What goes in the wash or the dryer. The name is enough, whatever aisle a store files it under.
  return n !~ 'dish' and n ~ ('(\ylaundry (detergent|pods?|pacs?|sheets?|strips?|soap|powder|liquid|booster|sanitizer|additive|bleach|beads?|scent|stain|starch)'
    || '|\yfabric (softener|conditioner|enhancer)'
    || '|\ydryer (sheets?|balls?|bars?)\y'
    || '|\yscent booster'
    || '|\yunstopables\y'
    || '|\yin-wash\y'
    || '|\y(wool|delicates) wash\y'
    || '|\ywrinkle releas'
    || '|\yspray starch\y'
    || '|\ycolou?r catcher'
    || '|\y(woolite|persil|dreft|purex|suavitel|zout|fels-naptha)\y'
    || '|\ytide (pods?|pacs?|pen|to go|liquid|powder|ultra|original|free|plus|hygienic|simply|evo|he)\y'
    || '|\ygain (flings|original|moonlight|island|ultra|super)\y'
    || '|\ydowny (ultra|april|light|infusions|rinse|wrinkle|free|nature)'
    || '|\ysnuggle (plus|superfresh|blue|exhilarations)\y'
    || '|\yall (free clear|mighty pacs|stainlifter)\y)')
    or n ~ '(\ystain (remover|stick|treater|fighter)|\yoxiclean\y)' and n !~ '(carpet|rug|upholster|grout|toilet|tooth|teeth|dentur|wood|deck|concrete|coffee|dish)'
    or n ~ 'detergent' and not v_dishes
    -- On the laundry aisle, unless it's never used up in the wash.
    or c ~ '(laundry|fabric care|fabric softener|dryer sheet|stain remover|detergent)' and not v_dishes and concat_ws(' ', n, c) !~ '(basket|hamper|sorter|drying rack|clothesline|clothespin|ironing board|\yirons?\y|steamer|lint roller|hanger|mesh bag|laundry bag|laundry room|storage|organiz|appliance|dryer vent|\yhoses?\y)';
end;
$$;

-- As in 0121, with the line for laundry care first. And "dishwasher" means the machine: "Dishwasher Pods" were refused as too big for a car.
create or replace function private.blocked_item(p_name text, p_detail text, p_category text, p_weight_lb numeric)
returns text language plpgsql immutable set search_path = public
as $$
declare
  n text := lower(concat_ws(' ', p_name, p_detail));
  c text := lower(coalesce(p_category, ''));
begin
  if private.laundry_care(p_name, p_detail, p_category) then return 'We do the laundry, so the Shop doesn''t sell laundry care.'; end if;
  if n ~ '\m(rx only|prescription only|requires a prescription)\M' or c ~ '\mprescription' then return 'It needs a prescription.'; end if;
  if n ~ '(pseudoephedrine|\mephedrine|\msudafed\M(?! ?pe)|claritin-?d|allegra-?d|zyrtec-?d|aleve-?d|advil cold (&|and) sinus)' then return 'It''s kept behind the counter, with an ID check.'; end if;
  if n ~ '(dextromethorphan|\mdxm\M|\mdm\M|robitussin|delsym|nyquil|dayquil|coricidin|theraflu|triaminic)' then return 'It''s a cough medicine California won''t sell to anyone under 18.'; end if;
  if n ~ '(nicotine|nicorette|nicoderm|tobacco|cigar|\mvap(e|es|ing|or pen)\M|\mzyn\M|e-?cig|hookah|rolling papers)' or c ~ '(tobacco|vap(e|ing)|smoking)' then return 'It''s tobacco or nicotine.'; end if;
  if n ~ '(\mcbd\M|cannabis|\mthc\M|kratom|\mdelta-?8)' then return 'It''s cannabis, CBD, or kratom.'; end if;
  if c ~ '(alcohol|beer|\mwines?\M|spirits|liquor)' and c !~ '(glass|barware|rack|cooler|rubbing)'
    or n ~ '(vodka|tequila|mezcal|bourbon|whiske?y|champagne|prosecco|hard seltzer|\mabv\M|pinot|cabernet|chardonnay|sauvignon|merlot|\mros[eé] wine)' and n !~ '(glass|mug|stein|decanter|stone|stopper|opener|flute|barrel plank|candle|scented|flavou?red (chips|sauce)|bbq|sauce)'
    or n ~ '\m(beer|wine)\M' and n !~ '(root beer|ginger beer|glass|mug|stein|opener|koozie|rack|stopper|aerator|cooler|fridge|bag|tote|carrier|charm|holder|tumbler|vinegar|wine (red|colou?r)|pong)' then return 'It''s alcohol.'; end if;
  if n ~ '(ammunition|\mammo\M|firearm|\mpistol|\mrifle|shotgun|handgun|\mbb gun|airsoft|pellet gun|crossbow|pepper spray|bear spray|stun gun|\mtaser|switchblade|firework|sparkler)' or c ~ '(ammunition|firearm|\mguns?\M)' then return 'It''s a weapon, or sold like one.'; end if;
  if n ~ '(spray paint|etching cream|butane|propane|gasoline|kerosene|lighter fluid|charcoal starter|muriatic|pool chlorine|car battery)' then return 'It''s age-checked or not safe to drive around with.'; end if;
  if c ~ '\m(grocery|groceries|produce|dairy|frozen|deli|bakery|meat|seafood|snacks?|candy|beverages?|food)\M' and c !~ '(pet|dog|cat|food (storage|prep|processor|scale)|bakeware|snack (container|cup|bag))' then return 'It''s grocery, and we don''t carry that yet.'; end if;
  if p_weight_lb > 40 then return 'It''s over 40 pounds.'; end if;
  if n ~ '\m(sofa|couch|sectional|mattress|refrigerator|dishwasher(?! ?(pods?|pacs?|packs?|tabs?|tablets?|powder|gel|liquid|detergent|soap|rinse|cleaner|safe))|washing machine|clothes dryer|treadmill|elliptical|kayak|paddle ?board|dresser|bookcase|armoire|bed frame|dining table|patio set|gazebo|canopy bed|plywood|drywall|lumber|water heater|gas grill|snow blower|riding mower|lawn mower|basketball hoop|trampoline|swing set)\M' and n !~ '(cover|pad\M|protector|topper|cleaner|magnet|part\M|filter|handle|leash|paddle\M|bag\M|sheet|toy|dollhouse|knob|pull\M)'
    or n ~ '\m(4[3-9]|[5-9][0-9]|1[01][0-9])( ?"|-? ?inch| ?in\.?)[^a-z]*(class|tv|smart|4k|oled|qled|monitor)' then return 'It''s too big for a car.'; end if;
  return null;
end;
$$;

/* However it got here, it doesn't go on sale. */
create or replace function private.no_laundry_care() returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if private.laundry_care(new.name, to_jsonb(new) ->> 'detail', to_jsonb(new) ->> 'category') then
    raise exception '%: We do the laundry, so the Shop doesn''t sell laundry care.', new.name using errcode = '22023', hint = 'said';
  end if;
  return new;
end;
$$;
revoke all on function private.laundry_care(text, text, text), private.no_laundry_care() from public, anon, authenticated;

update public.chain_items set status = 'hidden', updated_at = now() where status <> 'hidden' and private.laundry_care(name, detail, category);
update public.products set status = 'hidden' where status <> 'hidden' and private.laundry_care(name, null, null);

drop trigger if exists chain_items_no_laundry_care on public.chain_items;
create trigger chain_items_no_laundry_care before insert or update of name, detail, category, status on public.chain_items for each row when (new.status = 'live') execute function private.no_laundry_care();
drop trigger if exists products_no_laundry_care on public.products;
create trigger products_no_laundry_care before insert or update of name, status on public.products for each row when (new.status = 'live') execute function private.no_laundry_care();
