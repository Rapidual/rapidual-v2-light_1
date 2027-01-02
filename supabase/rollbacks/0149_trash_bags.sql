-- Undoes 0149. The laundry-care rule goes back to 0142, and the trash bags come off sale again.
create or replace function private.laundry_care(p_name text, p_detail text, p_category text)
returns boolean language plpgsql immutable set search_path = public
as $$
declare
  n text := lower(concat_ws(' ', p_name, p_detail));
  c text := lower(coalesce(p_category, ''));
  v_dishes boolean := n ~ 'dish' or (c ~ 'dish' and c !~ 'laundry');
begin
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
    or c ~ '(laundry|fabric care|fabric softener|dryer sheet|stain remover|detergent)' and not v_dishes and concat_ws(' ', n, c) !~ '(basket|hamper|sorter|drying rack|clothesline|clothespin|ironing board|\yirons?\y|steamer|lint roller|hanger|mesh bag|laundry bag|laundry room|storage|organiz|appliance|dryer vent|\yhoses?\y)';
end;
$$;

revoke all on function private.laundry_care(text, text, text) from public, anon, authenticated;

update public.chain_items
   set status = 'hidden', updated_at = now()
 where name = 'Glad ForceFlex Tall Kitchen Trash Bags, Gain Original'
   and status <> 'hidden'
   and private.laundry_care(name, detail, category);
