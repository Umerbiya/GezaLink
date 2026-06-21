import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.6';

interface WebhookPayload {
  type: 'INSERT' | 'UPDATE';
  table: string;
  record: any;
  schema: string;
  old_record: any | null;
}

serve(async (req) => {
  try {
    const payload: WebhookPayload = await req.json();

    if (payload.table !== 'listings') {
      return new Response(JSON.stringify({ error: 'Unsupported table' }), { status: 400 });
    }

    const listing = payload.record;
    
    // Create Supabase admin client
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    
    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error('Missing Supabase environment variables');
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Fetch the sub_city name since the webhook payload only has sub_city_id
    const { data: subCity } = await supabase
      .from('sub_cities')
      .select('name')
      .eq('id', listing.sub_city_id)
      .single();

    const subCityName = subCity?.name || '';
    
    // Construct token string
    // Computes: LOWER(title || ' ' || COALESCE(description, '') || ' ' || sub_city.name || ' ' || property_type)
    const rawString = `${listing.title || ''} ${listing.description || ''} ${subCityName} ${listing.property_type || ''}`.toLowerCase();
    
    // Tokenize and deduplicate
    const tokens = new Set(rawString.split(/\s+/).filter(t => t.length > 0));
    const deduplicatedTokens = Array.from(tokens).join(' ');

    // Update the record with the new search_vector_tokens
    const { error } = await supabase
      .from('listings')
      .update({ search_vector_tokens: deduplicatedTokens })
      .eq('id', listing.id);

    if (error) {
      console.error('Error updating search vector:', error);
      throw error;
    }

    return new Response(JSON.stringify({ success: true, id: listing.id }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    console.error('Edge Function Error:', error.message);
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }
});
