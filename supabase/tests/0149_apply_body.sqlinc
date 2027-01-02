-- Trash bags can carry a laundry scent in the name. That is not laundry care.
-- 0147 and 0148 are held by other open pull requests.

create or replace function private.laundry_care(p_name text, p_detail text, p_category text)
returns boolean language plpgsql immutable set search_path = public
as $$
declare
  n text := lower(concat_ws(' ', p_name, p_detail));
  c text := lower(coalesce(p_category, ''));
  v_dishes boolean := n ~ 'dish' or (c ~ 'dish' and c !~ 'laundry');
begin
  -- A scent name on a trash bag is not laundry care. "Gain Original" is the scent, not the detergent.
  if n ~ '\y(trash|garbage) bags?\y' then return false; end if;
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

revoke all on function private.laundry_care(text, text, text) from public, anon, authenticated;

-- The Walmart bags 0142 hid, because the name ends in Gain Original.
update public.chain_items
   set status = case when image_path is not null then 'live' else 'draft' end, updated_at = now()
 where name = 'Glad ForceFlex Tall Kitchen Trash Bags, Gain Original'
   and status = 'hidden'
   and not private.laundry_care(name, detail, category);
