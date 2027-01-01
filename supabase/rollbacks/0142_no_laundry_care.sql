-- Undoes 0142. What it took off sale stays off. Put an item back from Admin if you want it.
drop trigger if exists chain_items_no_laundry_care on public.chain_items;
drop trigger if exists products_no_laundry_care on public.products;
drop function if exists private.no_laundry_care();
create or replace function private.blocked_item(p_name text, p_detail text, p_category text, p_weight_lb numeric)
returns text language plpgsql immutable set search_path = public
as $$
declare
  n text := lower(concat_ws(' ', p_name, p_detail));
  c text := lower(coalesce(p_category, ''));
begin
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
  if n ~ '\m(sofa|couch|sectional|mattress|refrigerator|dishwasher|washing machine|clothes dryer|treadmill|elliptical|kayak|paddle ?board|dresser|bookcase|armoire|bed frame|dining table|patio set|gazebo|canopy bed|plywood|drywall|lumber|water heater|gas grill|snow blower|riding mower|lawn mower|basketball hoop|trampoline|swing set)\M' and n !~ '(cover|pad\M|protector|topper|cleaner|magnet|part\M|filter|handle|leash|paddle\M|bag\M|sheet|toy|dollhouse|knob|pull\M)'
    or n ~ '\m(4[3-9]|[5-9][0-9]|1[01][0-9])( ?"|-? ?inch| ?in\.?)[^a-z]*(class|tv|smart|4k|oled|qled|monitor)' then return 'It''s too big for a car.'; end if;
  return null;
end;
$$;
drop function if exists private.laundry_care(text, text, text);
