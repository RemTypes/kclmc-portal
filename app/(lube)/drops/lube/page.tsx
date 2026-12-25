'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { supabaseMock, ShopItem } from '@/lib/supabase';

export default function LubeDropsPage() {
  const [garment, setGarment] = useState('');
  const [size, setSize] = useState('M');
  const [category, setCategory] = useState('');
  const [email, setEmail] = useState('');
  const [orderCode, setOrderCode] = useState('');
  const [shopItems, setShopItems] = useState<ShopItem[]>([]);
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    async function fetchData() {
      try {
        const res = await fetch('/api/content?table=shop_items&brand=LUBE');
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json.items)) {
            const lubeItems: ShopItem[] = json.items.map((item: any) => ({
              id: item.id,
              name: item.name,
              brand: 'LUBE',
              currentMoq: item.current_moq ?? item.currentMoq ?? 0,
              targetMoq: item.target_moq ?? item.targetMoq ?? 30,
              garmentTypes: item.garment_types ?? item.garmentTypes ?? '',
              price: item.price_pence !== undefined ? item.price_pence / 100 : (item.price ?? 20),
            }));
            setShopItems(lubeItems);
            if (lubeItems.length > 0) setGarment(lubeItems[0].name);
            setLoading(false);
            return;
          }
        }
      } catch (err) {
        console.error('Error fetching LUBE drops:', err);
      }

      const { data } = await supabaseMock.from('shop_items').select<ShopItem>();
      const lubeItems = (data || []).filter(item => item.brand === 'LUBE');
      setShopItems(lubeItems);
      if (lubeItems.length > 0) setGarment(lubeItems[0].name);
      setLoading(false);
    }
    fetchData();
  }, []);
  
  const selectedItem = shopItems.find(i => i.name === garment);
  const progress = selectedItem && selectedItem.targetMoq > 0 
    ? Math.min(100, Math.round((selectedItem.currentMoq / selectedItem.targetMoq) * 100))
    : 0;

  const handleOrder = async () => {
    const res = await fetch('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ 
        brand: 'LUBE',
        garment,
        size,
        customText: category,
        customerName: email,
        ...(selectedItem && selectedItem.price > 0 ? { total: selectedItem.price } : {}),
        items: [{ name: garment, size }]
      }),
      headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json();
    setOrderCode(data.orderCode);
  };
  
  return (
    <div className="min-h-screen bg-lube-black text-lube-chalk p-8 font-mono">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-5xl font-black uppercase mb-4">LUBE Merch Drop</h1>
        <p className="text-xl mb-8 text-lube-chalk">Group-buy for the official 2026 Series.</p>
        
        {loading ? (
          <div className="border-2 border-lube-chalk p-8 mb-8 text-center animate-pulse">Loading live drops...</div>
        ) : shopItems.length === 0 ? (
          <div className="border-2 border-lube-chalk p-8 mb-8 text-center text-zinc-400">No active LUBE drops at the moment.</div>
        ) : (
        <div className="border-2 border-lube-chalk p-8 mb-8 relative">
          <div className="flex flex-col md:flex-row gap-8">
            <div className="flex-1 bg-lube-asphalt aspect-square flex items-center justify-center border border-lube-chalk/30 text-6xl">
              ⚪
            </div>
            <div className="flex-1 flex flex-col justify-center">
              
              <label className="block mb-2 font-bold uppercase text-xs tracking-widest text-lube-chalk">Garment</label>
              <select value={garment} onChange={e => setGarment(e.target.value)} className="w-full p-3 mb-4 bg-lube-asphalt text-lube-chalk border border-lube-chalk/30 focus:outline-none focus:border-lube-chalk">
                {shopItems.map(g => <option key={g.id} value={g.name}>{g.name} (£{g.price})</option>)}
              </select>
              
              <div className="flex gap-4 mb-4">
                <div className="flex-1">
                  <label className="block mb-2 font-bold uppercase text-xs tracking-widest text-lube-chalk">Size</label>
                  <select value={size} onChange={e => setSize(e.target.value)} className="w-full p-3 bg-lube-asphalt text-lube-chalk border border-lube-chalk/30 focus:outline-none focus:border-lube-chalk">
                    {['XS', 'S', 'M', 'L', 'XL', 'XXL'].map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="flex-1">
                  <label className="block mb-2 font-bold uppercase text-xs tracking-widest text-lube-chalk">Uni/Category</label>
                  <input type="text" value={category} onChange={e => setCategory(e.target.value)} className="w-full p-3 bg-lube-asphalt text-lube-chalk border border-lube-chalk/30 focus:outline-none focus:border-lube-chalk" placeholder="e.g. KCL" />
                </div>
              </div>
              
              <label className="block mb-2 font-bold uppercase text-xs tracking-widest text-lube-chalk">Customer Email</label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} className="w-full p-3 mb-6 bg-lube-asphalt text-lube-chalk border border-lube-chalk/30 focus:outline-none focus:border-lube-chalk" placeholder="Email" />
              
              <div className="mb-6">
                <div className="flex justify-between mb-2 uppercase text-xs tracking-widest">
                  <span>MOQ Progress ({selectedItem?.currentMoq}/{selectedItem?.targetMoq})</span>
                  <span>{progress}%</span>
                </div>
                <div className="w-full bg-lube-asphalt h-2 border border-lube-chalk/30">
                  <div className="bg-lube-chalk h-full transition-all duration-500" style={{ width: `${progress}%` }}></div>
                </div>
              </div>
              
              {!orderCode ? (
                <button onClick={handleOrder} className="w-full bg-lube-chalk text-lube-black font-bold py-4 uppercase tracking-widest hover:bg-white transition-colors">
                  Pre-order Now
                </button>
              ) : (
                <div className="bg-lube-asphalt border border-lube-chalk p-4 text-center">
                  <p className="mb-2 uppercase text-xs tracking-widest text-lube-chalk">Order Created</p>
                  <div className="flex items-center justify-center gap-4 mb-4">
                    <span className="text-2xl font-black">{orderCode}</span>
                    <button onClick={() => navigator.clipboard.writeText(orderCode)} className="px-3 py-1 border border-lube-chalk/30 hover:bg-lube-chalk hover:text-lube-black text-xs uppercase tracking-widest transition-colors">Copy</button>
                  </div>
                  <Link href={`/pass/${orderCode}`} className="block w-full py-2 bg-lube-chalk text-lube-black font-bold uppercase tracking-widest text-sm hover:bg-white transition-colors">
                    View Digital Pass
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
