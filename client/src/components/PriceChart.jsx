import React, { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
} from 'lightweight-charts';
import { apiFetch } from '../utils/api.js';
import { formatCompact, formatPrice } from '../utils/format.js';
import { computeBollinger, computeEMA, computeSMA, computeVWAP } from '../utils/indicators.js';

const RANGES = [
  { id: '1d', label: '1D', interval: '5m' },
  { id: '5d', label: '5D', interval: '15m' },
  { id: '1mo', label: '1M', interval: '1h' },
  { id: '3mo', label: '3M', interval: '1d' },
  { id: '1y', label: '1Y', interval: '1d' },
  { id: '5y', label: '5Y', interval: '1wk' },
];

export default function PriceChart({
  symbol,
  quote,
  position,
  pendingOrders = [],
}) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const candleSeriesRef = useRef(null);
  const volSeriesRef = useRef(null);
  const indicatorSeriesRef = useRef({});
  const priceLinesRef = useRef([]);

  const [range, setRange] = useState('1d');
  const [candles, setCandles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hud, setHud] = useState(null);
  const [indicators, setIndicators] = useState({
    SMA20: true,
    EMA50: false,
    VWAP: false,
    BB: false,
  });

  // Load OHLCV data
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const cfg = RANGES.find((r) => r.id === range) || RANGES[0];
        const data = await apiFetch(
          `/api/market/chart/${encodeURIComponent(symbol)}?range=${cfg.id}&interval=${cfg.interval}`
        );
        if (!cancelled) {
          const clean = (data.candles || [])
            .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
            .sort((a, b) => a.time - b.time);
          setCandles(clean);
          if (clean.length) setHud(clean[clean.length - 1]);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Failed to load chart data');
          setCandles([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [symbol, range]);

  // Initialize lightweight-charts v5 once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0a0c10' },
        textColor: '#9aa7b8',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#141a24' },
        horzLines: { color: '#141a24' },
      },
      crosshair: {
        vertLine: { color: '#ff9900', width: 1, style: LineStyle.Dashed },
        horzLine: { color: '#ff9900', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: '#222a36',
      },
      timeScale: {
        borderColor: '#222a36',
        timeVisible: true,
        secondsVisible: false,
      },
      width: el.clientWidth || 600,
      height: el.clientHeight || 260,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00d26a',
      downColor: '#ff3b3b',
      borderVisible: false,
      wickUpColor: '#00d26a',
      wickDownColor: '#ff3b3b',
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.seriesData) return;
      const bar = param.seriesData.get(candleSeries);
      const vol = param.seriesData.get(volSeries);
      if (bar) {
        setHud({
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: vol?.value ?? 0,
        });
      }
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    ro.observe(el);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volSeriesRef.current = null;
      indicatorSeriesRef.current = {};
      priceLinesRef.current = [];
    };
  }, []);

  // Update candle & indicator data
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volSeries = volSeriesRef.current;
    if (!chart || !candleSeries || !volSeries) return;

    chart.timeScale().applyOptions({
      timeVisible: range === '1d' || range === '5d' || range === '1mo',
    });

    if (!candles.length) {
      candleSeries.setData([]);
      volSeries.setData([]);
      return;
    }

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    volSeries.setData(
      candles.map((c) => ({
        time: c.time,
        value: c.volume || 0,
        color: c.close >= c.open ? 'rgba(0, 210, 106, 0.28)' : 'rgba(255, 59, 59, 0.28)',
      }))
    );

    // Clean old indicator series
    for (const s of Object.values(indicatorSeriesRef.current)) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore
      }
    }
    indicatorSeriesRef.current = {};

    if (indicators.SMA20) {
      const s = chart.addSeries(LineSeries, {
        color: '#ff9900',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      s.setData(computeSMA(candles, 20));
      indicatorSeriesRef.current.SMA20 = s;
    }
    if (indicators.EMA50) {
      const s = chart.addSeries(LineSeries, {
        color: '#38bdf8',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      s.setData(computeEMA(candles, 50));
      indicatorSeriesRef.current.EMA50 = s;
    }
    if (indicators.VWAP) {
      const s = chart.addSeries(LineSeries, {
        color: '#facc15',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      s.setData(computeVWAP(candles));
      indicatorSeriesRef.current.VWAP = s;
    }
    if (indicators.BB) {
      const bb = computeBollinger(candles, 20, 2);
      const u = chart.addSeries(LineSeries, {
        color: 'rgba(148, 163, 184, 0.55)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const l = chart.addSeries(LineSeries, {
        color: 'rgba(148, 163, 184, 0.55)',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      u.setData(bb.upper);
      l.setData(bb.lower);
      indicatorSeriesRef.current.BB_U = u;
      indicatorSeriesRef.current.BB_L = l;
    }

    chart.timeScale().fitContent();
  }, [candles, indicators, range]);

  // Live update rightmost candle when quote ticks
  useEffect(() => {
    if (!candleSeriesRef.current || !candles.length || !quote?.price || range !== '1d') return;
    const last = candles[candles.length - 1];
    if (!last) return;
    if (Math.abs(quote.price - last.close) / last.close < 0.15) {
      candleSeriesRef.current.update({
        time: last.time,
        open: last.open,
        high: Math.max(last.high, quote.price),
        low: Math.min(last.low, quote.price),
        close: quote.price,
      });
    }
  }, [quote?.price, candles, range]);

  // Draw Position Entry & Pending Order Price Lines
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    for (const pl of priceLinesRef.current) {
      try {
        candleSeries.removePriceLine(pl);
      } catch {
        // ignore
      }
    }
    priceLinesRef.current = [];

    if (position && position.avg_price > 0) {
      const pl = candleSeries.createPriceLine({
        price: position.avg_price,
        color: '#ff9900',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `${position.quantity > 0 ? 'LONG' : 'SHORT'} ${Math.abs(position.quantity)}`,
      });
      priceLinesRef.current.push(pl);
    }

    for (const ord of pendingOrders) {
      if (ord.symbol !== symbol) continue;
      const targetPrice = ord.limit_price || ord.stop_price;
      if (!targetPrice) continue;
      const pl = candleSeries.createPriceLine({
        price: targetPrice,
        color: ord.side === 'BUY' ? '#00d26a' : '#ff3b3b',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: `${ord.order_type} ${ord.side}`,
      });
      priceLinesRef.current.push(pl);
    }
  }, [position, pendingOrders, symbol, candles]);

  const toggleInd = (key) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const cur = quote?.currency || 'USD';

  return (
    <section className="chart-panel" data-tour="price-chart" aria-label="Price chart and technical indicators">
      <div className="chart-toolbar">
        <div className="toolbar-group">
          {RANGES.map((r) => (
            <button
              key={r.id}
              id={`chart-range-${r.id}`}
              type="button"
              className={`chip-btn ${range === r.id ? 'active' : ''}`}
              onClick={() => setRange(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="toolbar-group">
          {['SMA20', 'EMA50', 'VWAP', 'BB'].map((ind) => (
            <button
              key={ind}
              type="button"
              className={`chip-btn ${indicators[ind] ? 'cyan-active' : ''}`}
              onClick={() => toggleInd(ind)}
            >
              {ind}
            </button>
          ))}
        </div>
      </div>

      <div className="chart-canvas-wrap">
        {hud && (
          <div className="chart-hud">
            <span className="text-amber">{symbol}</span>
            <span>O: {formatPrice(hud.open, cur)}</span>
            <span>H: {formatPrice(hud.high, cur)}</span>
            <span>L: {formatPrice(hud.low, cur)}</span>
            <span>C: {formatPrice(hud.close, cur)}</span>
            <span>VOL: {formatCompact(hud.volume)}</span>
          </div>
        )}
        {loading && !candles.length && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text-muted)',
              fontFamily: 'var(--font-mono)',
              zIndex: 4,
            }}
          >
            LOADING MARKET DATA...
          </div>
        )}
        {error && !candles.length && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--red)',
              fontFamily: 'var(--font-mono)',
              zIndex: 4,
            }}
          >
            {error}
          </div>
        )}
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      </div>
    </section>
  );
}
