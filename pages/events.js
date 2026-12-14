import Head from 'next/head';
import Seo from "../components/Seo";
import { PAGE_META } from "../lib/seo";
import Link from 'next/link';

import { upcomingEvents, mediaAppearances, pastMediaStories } from '../lib/events';
import { trackOutboundRetailerClick } from '../lib/analytics';

export default function Events() {
  const eventSchemas = upcomingEvents
    .filter(e => e.schemaData)
    .map(e => e.schemaData);

  const handleDownloadICS = (e, event) => {
    e.preventDefault();
    if (!event.schemaData) return;
    
    const formatDate = (dateStr) => {
      const d = new Date(dateStr);
      return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    };

    const start = formatDate(event.schemaData.startDate);
    const end = formatDate(event.schemaData.endDate);
    const title = event.schemaData.name;
    const registerUrl = event.linkUrl && event.linkUrl !== '#' ? event.linkUrl : 'https://www.confidenceofthemob.com/events';
    const desc = `${event.schemaData.description}\\n\\nRegister / More info: ${registerUrl}`;
    const placeName = event.schemaData.location.name;
    const addr = event.schemaData.location.address;
    const loc = `${placeName}, ${addr.streetAddress}, ${addr.addressLocality}, ${addr.addressRegion} ${addr.postalCode}`;

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Confidence of The Mob//Events//EN',
      'BEGIN:VEVENT',
      `UID:${event.id}@confidenceofthemob.com`,
      `DTSTAMP:${formatDate(new Date().toISOString())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${title}`,
      `DESCRIPTION:${desc}`,
      `URL:${registerUrl}`,
      `LOCATION:${loc}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'confidence_of_the_mob_event.ics');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-stone-950 min-h-screen">
      <Seo meta={PAGE_META["/events"]} />
      
      {eventSchemas.length > 0 && (
        <Head>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(eventSchemas) }}
          />
        </Head>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 md:py-24">
        <div className="max-w-4xl mx-auto text-center mb-16 animate-fade-in">
          <p className="text-xs text-accent-red font-mono-file mb-2 tracking-widest uppercase">PUBLIC SCHEDULE & PRESS</p>
          <h1 className="text-4xl sm:text-5xl font-bold mb-6 text-white">Events & Media</h1>
          <p className="text-lg text-stone-400">
            Upcoming appearances, book signings, and recent media coverage.
          </p>
        </div>

        {/* Upcoming Events Section */}
        <div className="mb-20">
          <h2 className="text-2xl font-bold text-white mb-8 border-b border-stone-800 pb-4 font-mono-file uppercase tracking-wider">
            <span className="text-accent-red mr-2">//</span> Upcoming Events
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {upcomingEvents.map((event) => (
              <div key={event.id} className="bg-stone-900 border border-stone-800 rounded-xl overflow-hidden hover:border-stone-600 transition-colors duration-300 group flex flex-col">
                {event.linkUrl && event.linkUrl !== "#" ? (
                  <a href={event.linkUrl} target="_blank" rel="noopener noreferrer" className="relative h-48 block bg-stone-800 overflow-hidden">
                    <img 
                      src={event.imageUrl} 
                      alt={event.title} 
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        e.target.nextElementSibling.style.display = 'flex';
                      }}
                    />
                    <div className="absolute inset-0 hidden items-center justify-center bg-stone-800 text-stone-600 font-mono-file text-sm uppercase tracking-widest">
                      [NO IMAGE AVAILABLE]
                    </div>
                    <div className="absolute top-4 left-4 bg-accent-red text-white text-xs font-bold px-3 py-1 rounded uppercase tracking-wider shadow-lg">
                      {event.type}
                    </div>
                  </a>
                ) : (
                  <div className="relative h-48 block bg-stone-800 overflow-hidden">
                    <img 
                      src={event.imageUrl} 
                      alt={event.title} 
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        e.target.nextElementSibling.style.display = 'flex';
                      }}
                    />
                    <div className="absolute inset-0 hidden items-center justify-center bg-stone-800 text-stone-600 font-mono-file text-sm uppercase tracking-widest">
                      [NO IMAGE AVAILABLE]
                    </div>
                    <div className="absolute top-4 left-4 bg-accent-red text-white text-xs font-bold px-3 py-1 rounded uppercase tracking-wider shadow-lg">
                      {event.type}
                    </div>
                  </div>
                )}
                <div className="p-6 flex-grow flex flex-col">
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h3 className="text-xl font-bold text-white mb-1 group-hover:text-accent-red transition-colors">{event.title}</h3>
                      <p className="text-sm text-stone-500 font-mono-file">{event.date} • {event.location}</p>
                    </div>
                  </div>
                  <p className="text-stone-400 text-sm leading-relaxed mb-6 flex-grow">
                    {event.description}
                  </p>
                  <div className="mt-auto flex flex-col gap-3">
                    {event.linkUrl && event.linkUrl !== "#" ? (
                      <a href={event.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center text-sm font-bold text-white bg-accent-red hover:bg-red-600 transition-all duration-300 font-mono-file tracking-wider uppercase py-2.5 px-4 rounded-lg shadow-file group/btn">
                        {event.linkText} 
                        <svg className="w-4 h-4 ml-2 group-hover/btn:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3"></path></svg>
                      </a>
                    ) : (
                      <span className="inline-flex items-center text-sm font-bold text-stone-500 font-mono-file tracking-wider uppercase py-2 px-1">
                        {event.linkText}
                      </span>
                    )}
                    {event.secondaryLinkUrl && event.secondaryLinkUrl !== "#" && (
                      <a href={event.secondaryLinkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-sm font-bold text-white hover:text-accent-red transition-colors font-mono-file tracking-wider uppercase">
                        {event.secondaryLinkText} 
                        <svg className="w-4 h-4 ml-2 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3"></path></svg>
                      </a>
                    )}
                    {event.schemaData && (
                      <button 
                        onClick={(e) => handleDownloadICS(e, event)}
                        className="inline-flex items-center text-sm font-bold text-stone-400 hover:text-white transition-colors font-mono-file tracking-wider uppercase text-left pt-2 border-t border-stone-800"
                      >
                        <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg>
                        Add to Calendar (.ics)
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Media Appearances Section */}
        <div>
          <h2 className="text-2xl font-bold text-white mb-8 border-b border-stone-800 pb-4 font-mono-file uppercase tracking-wider">
            <span className="text-accent-red mr-2">//</span> Media Appearances
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {mediaAppearances.map((media) => (
              <div key={media.id} className="bg-stone-900 border border-stone-800 rounded-xl overflow-hidden hover:border-stone-600 transition-colors duration-300 group flex flex-col">
                {media.linkUrl && media.linkUrl !== "#" ? (
                  <a href={media.linkUrl} target="_blank" rel="noopener noreferrer" className="relative h-48 block bg-stone-800 overflow-hidden">
                    <img 
                      src={media.imageUrl} 
                      alt={media.title} 
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        e.target.nextElementSibling.style.display = 'flex';
                      }}
                    />
                    <div className="absolute inset-0 hidden items-center justify-center bg-stone-800 text-stone-600 font-mono-file text-sm uppercase tracking-widest">
                      [NO IMAGE AVAILABLE]
                    </div>
                    <div className="absolute top-4 left-4 bg-stone-700 text-white text-xs font-bold px-3 py-1 rounded uppercase tracking-wider shadow-lg">
                      {media.type}
                    </div>
                  </a>
                ) : (
                  <div className="relative h-48 block bg-stone-800 overflow-hidden">
                    <img 
                      src={media.imageUrl} 
                      alt={media.title} 
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        e.target.nextElementSibling.style.display = 'flex';
                      }}
                    />
                    <div className="absolute inset-0 hidden items-center justify-center bg-stone-800 text-stone-600 font-mono-file text-sm uppercase tracking-widest">
                      [NO IMAGE AVAILABLE]
                    </div>
                    <div className="absolute top-4 left-4 bg-stone-700 text-white text-xs font-bold px-3 py-1 rounded uppercase tracking-wider shadow-lg">
                      {media.type}
                    </div>
                  </div>
                )}
                <div className="p-6 flex-grow flex flex-col">
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h3 className="text-xl font-bold text-white mb-1 group-hover:text-accent-red transition-colors">{media.title}</h3>
                      <p className="text-sm text-stone-500 font-mono-file">{media.date} • {media.location}</p>
                    </div>
                  </div>
                  <p className="text-stone-400 text-sm leading-relaxed mb-6 flex-grow">
                    {media.description}
                  </p>
                  {media.extraLinks && media.extraLinks.length > 0 ? (
                    <div className="mt-auto flex flex-col gap-3">
                      <a href={media.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center text-sm font-bold text-white bg-accent-red hover:bg-red-600 transition-all duration-300 font-mono-file tracking-wider uppercase py-2.5 px-4 rounded-lg shadow-file group/btn">
                        <svg className="w-4 h-4 mr-2 shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 00-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 00.502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 002.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 002.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" /></svg>
                        {media.linkText}
                        <svg className="w-4 h-4 ml-2 group-hover/btn:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3"></path></svg>
                      </a>
                      <div className="pt-2 border-t border-stone-800 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-stone-500 font-mono-file uppercase tracking-wider mr-1">Listen:</span>
                        {media.extraLinks.map((extra) => (
                          <a
                            key={extra.label}
                            href={extra.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-stone-300 hover:text-white bg-stone-800 hover:bg-stone-700 border border-stone-700 hover:border-stone-500 px-3 py-1.5 rounded-md transition-colors font-mono-file tracking-wider uppercase"
                          >
                            {extra.platform === "spotify" && (
                              <svg className="w-3.5 h-3.5 text-[#1DB954] shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.72 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" /></svg>
                            )}
                            {extra.platform === "apple" && (
                              <svg className="w-3.5 h-3.5 text-[#D56DFB] shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                <path d="M5.2 17.5a8.5 8.5 0 1113.6 0" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                <path d="M8.1 14.8a5 5 0 117.8 0" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                <circle cx="12" cy="11" r="1.75" fill="currentColor" />
                                <path d="M10.25 14.4c0-.9.78-1.55 1.75-1.55s1.75.65 1.75 1.55l-.55 5.8a1.2 1.2 0 01-2.4 0l-.55-5.8z" fill="currentColor" />
                              </svg>
                            )}
                            {extra.label}
                          </a>
                        ))}
                      </div>
                      {media.buyLink && (
                        <div className="pt-2 border-t border-stone-800">
                          <a
                            href={media.buyLink.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() =>
                              trackOutboundRetailerClick({
                                retailer: media.buyLink.retailer,
                                format: 'paperback',
                                value: 16.99,
                                group: 'events_australia',
                                sourcePage: '/events',
                                sku: media.buyLink.sku,
                              })
                            }
                            className="inline-flex items-center justify-between w-full text-xs font-bold text-paper hover:text-white bg-stone-800/80 hover:bg-stone-700 border border-stone-700 hover:border-stamp px-3.5 py-2 rounded-md transition-colors font-mono-file tracking-wider uppercase"
                          >
                            <span>{media.buyLink.label} ({media.buyLink.retailer})</span>
                            <span className="text-accent-red ml-2">→</span>
                          </a>
                        </div>
                      )}
                    </div>
                  ) : media.linkUrl && media.linkUrl !== "#" ? (
                    <a href={media.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-sm font-bold text-white hover:text-accent-red transition-colors font-mono-file tracking-wider uppercase mt-auto">
                      {media.linkText}
                      <svg className="w-4 h-4 ml-2 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3"></path></svg>
                    </a>
                  ) : (
                    <span className="inline-flex items-center text-sm font-bold text-stone-500 font-mono-file tracking-wider uppercase mt-auto">
                      {media.linkText}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Past Coverage Section */}
        <div className="mt-20">
          <h2 className="text-2xl font-bold text-white mb-8 border-b border-stone-800 pb-4 font-mono-file uppercase tracking-wider">
            <span className="text-accent-red mr-2">//</span> Past Coverage & Features
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {pastMediaStories.map((story) => (
              <div key={story.id} className="bg-stone-900 border border-stone-800 rounded-xl overflow-hidden hover:border-stone-600 transition-colors duration-300 group flex flex-col">
                {story.linkUrl && story.linkUrl !== "#" ? (
                  <a href={story.linkUrl} target="_blank" rel="noopener noreferrer" className="relative h-48 block bg-stone-800 overflow-hidden">
                    <img 
                      src={story.imageUrl} 
                      alt={story.title} 
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        e.target.nextElementSibling.style.display = 'flex';
                      }}
                    />
                    <div className="absolute inset-0 hidden items-center justify-center bg-stone-800 text-stone-600 font-mono-file text-sm uppercase tracking-widest">
                      [NO IMAGE AVAILABLE]
                    </div>
                    <div className="absolute top-4 left-4 bg-stone-700 text-white text-xs font-bold px-3 py-1 rounded uppercase tracking-wider shadow-lg">
                      {story.type}
                    </div>
                  </a>
                ) : (
                  <div className="relative h-48 block bg-stone-800 overflow-hidden">
                    <img 
                      src={story.imageUrl} 
                      alt={story.title} 
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.target.style.display = 'none';
                        e.target.nextElementSibling.style.display = 'flex';
                      }}
                    />
                    <div className="absolute inset-0 hidden items-center justify-center bg-stone-800 text-stone-600 font-mono-file text-sm uppercase tracking-widest">
                      [NO IMAGE AVAILABLE]
                    </div>
                    <div className="absolute top-4 left-4 bg-stone-700 text-white text-xs font-bold px-3 py-1 rounded uppercase tracking-wider shadow-lg">
                      {story.type}
                    </div>
                  </div>
                )}
                <div className="p-6 flex-grow flex flex-col">
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h3 className="text-xl font-bold text-white mb-1 group-hover:text-accent-red transition-colors">{story.title}</h3>
                      <p className="text-sm text-stone-500 font-mono-file">{story.date} • {story.location}</p>
                    </div>
                  </div>
                  <p className="text-stone-400 text-sm leading-relaxed mb-6 flex-grow">
                    {story.description}
                  </p>
                  {story.linkUrl && story.linkUrl !== "#" ? (
                    <a href={story.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-sm font-bold text-white hover:text-accent-red transition-colors font-mono-file tracking-wider uppercase mt-auto">
                      {story.linkText}
                      <svg className="w-4 h-4 ml-2 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3"></path></svg>
                    </a>
                  ) : (
                    <span className="inline-flex items-center text-sm font-bold text-stone-500 font-mono-file tracking-wider uppercase mt-auto">
                      {story.linkText}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
}
