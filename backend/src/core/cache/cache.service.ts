import { Injectable, Logger } from "@nestjs/common";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private hitCount = 0;
  private missCount = 0;

  private readonly maxCapacity = 1000;

  /**
   * جلب قيمة من الكاش إذا كانت صالحة وغير منتهية الصلاحية
   */
  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.missCount++;
      return undefined;
    }

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.missCount++;
      return undefined;
    }

    // LRU refresh: re-insert so it becomes most recently used
    this.store.delete(key);
    this.store.set(key, entry);

    this.hitCount++;
    return entry.value as T;
  }

  /**
   * حفظ قيمة في الكاش مع تحديد مدة الصلاحية بالملي ثانية (الافتراضي: 5 دقائق)
   */
  set<T>(key: string, value: T, ttlMs = 5 * 60 * 1000): void {
    // Evict oldest if reached capacity
    if (this.store.size >= this.maxCapacity && !this.store.has(key)) {
      const firstKey = this.store.keys().next().value;
      if (firstKey) {
        this.store.delete(firstKey);
      }
    }

    // Refresh position
    this.store.delete(key);
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  /**
   * جلب القيمة من الكاش إذا كانت موجودة، أو استدعاء الدالة الممررة وتخزين النتيجة تلقائياً
   */
  async getOrSet<T>(key: string, factory: () => Promise<T>, ttlMs = 5 * 60 * 1000): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    const fresh = await factory();
    this.set(key, fresh, ttlMs);
    return fresh;
  }

  /**
   * حذف مفتاح محدد من الكاش وإبطال البادئات المرتبطة تلقائياً
   */
  delete(key: string): void {
    this.store.delete(key);
  }

  /**
   * إبطال نطاق كامل (مثل 'catalog' أو 'treasury' أو 'reports')
   */
  invalidateDomain(domain: string): void {
    this.invalidatePrefix(`${domain}:`);
  }

  /**
   * إبطال كافة المفاتيح التي تطابق بادئة معينة (مثل 'catalog:')
   */
  invalidatePrefix(prefix: string): void {
    let count = 0;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        count++;
      }
    }
    if (count > 0) {
      this.logger.debug(`Invalidated ${count} cache entries with prefix: ${prefix}`);
    }
  }

  /**
   * إحصائيات أداء الكاش
   */
  getStats() {
    const total = this.hitCount + this.missCount;
    const ratio = total > 0 ? ((this.hitCount / total) * 100).toFixed(1) + "%" : "0%";
    return {
      size: this.store.size,
      hits: this.hitCount,
      misses: this.missCount,
      hitRatio: ratio,
    };
  }

  /**
   * مسح كامل الكاش
   */
  clear(): void {
    this.store.clear();
    this.hitCount = 0;
    this.missCount = 0;
  }
}
