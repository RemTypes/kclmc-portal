export interface Order {
  id: string;
  orderCode: string;
  customerName: string;
  customerEmail?: string;
  items: any[];
  status: 'PENDING' | 'PAID' | 'FULFILLED' | 'CANCELLED' | 'COLLECTED' | 'REFUNDED';
  total: number;
  brand?: 'KCL' | 'LUBE';
  createdAt?: string;
  updatedAt?: string;
}

export interface TelemetryEvent {
  id: string;
  type: string;
  payload: any;
  timestamp: number;
}

class Store {
  orders: Order[] = [
    {
      id: '1',
      orderCode: 'KCL-1234',
      customerName: 'Alice Climber',
      customerEmail: 'alice@kcl.ac.uk',
      items: [{ name: 'KCLMC Tee', size: 'M' }],
      status: 'PAID',
      total: 20,
      brand: 'KCL',
    },
    {
      id: '2',
      orderCode: 'LUB-5678',
      customerName: 'Bob Boulderer',
      customerEmail: 'bob@kcl.ac.uk',
      items: [{ name: 'LUBE Hoodie', size: 'L' }],
      status: 'PENDING',
      total: 40,
      brand: 'LUBE',
    },
  ];
  telemetry: TelemetryEvent[] = [];

  addOrder(order: Order) {
    this.orders.push(order);
  }

  getOrders() {
    return this.orders;
  }

  getOrder(code: string) {
    const clean = String(code || '').trim().toUpperCase();
    return this.orders.find(o => o.orderCode.toUpperCase() === clean);
  }

  updateOrderStatus(code: string, status: Order['status']) {
    const order = this.getOrder(code);
    if (order) {
      order.status = status;
      order.updatedAt = new Date().toISOString();
    }
  }

  logEvent(event: TelemetryEvent) {
    this.telemetry.push(event);
  }

  getTelemetry() {
    return this.telemetry;
  }
}

export const store = new Store();
