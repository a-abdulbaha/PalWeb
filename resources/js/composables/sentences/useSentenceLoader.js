import {useResourceLoader} from "../resources/useResourceLoader.js";

export async function fetchSentencesById(ids) {
    const sentences = {};

    for (let i = 0; i < ids.length; i += 100) {
        const {data} = await axios.get('/api/sentences/many', {
            params: {ids: ids.slice(i, i + 100)},
        });
        Object.assign(sentences, data.sentences);
    }
    return sentences;
}

export function useSentenceLoader() {
    const {
        model: sentence,
        notFound: sentenceNotFound,
        isLoading: isLoadingSentence,
        setModel: setSentence,
        fetchShowModel: fetchShowSentence,
        fetchEditModel: fetchEditSentence,
        fetchRandomModel: fetchRandomSentence,
    } = useResourceLoader({
        routeBase: 'sentences',
        routeParam: 'sentence',
        extractModel: (response) => response.data.sentence ?? null,
    });

    return {
        sentence,
        sentenceNotFound,
        isLoadingSentence,
        setSentence,
        fetchShowSentence,
        fetchEditSentence,
        fetchRandomSentence,
    };
}
